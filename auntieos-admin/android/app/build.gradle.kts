import java.lang.management.ManagementFactory
import java.util.Properties
import java.io.ByteArrayOutputStream

/**
 * Version identity, derived from git so it cannot silently repeat.
 *
 * Both helpers FALL BACK rather than failing the build: a source zip with no
 * .git still has to compile. The fallbacks are deliberately obvious (0 / "nogit")
 * so an un-versioned artifact is recognisable instead of masquerading as a real
 * release.
 */
fun gitOutput(vararg args: String, fallback: String): String =
    try {
        val out = ByteArrayOutputStream()
        val proc = ProcessBuilder(*args)
            .directory(rootDir)
            .redirectErrorStream(true)
            .start()
        proc.inputStream.copyTo(out)
        if (proc.waitFor() == 0) out.toString().trim().ifEmpty { fallback } else fallback
    } catch (_: Exception) {
        fallback
    }

/** Monotonic across a linear history, which is what Android requires of versionCode. */
fun gitCommitCount(): Int = gitOutput("git", "rev-list", "--count", "HEAD", fallback = "0").toIntOrNull() ?: 0

/**
 * The release number (#1061, D-2026-09-30-RELEASE-VERSIONS): RELEASE_VERSION
 * when scripts/release.sh builds (step 0 chose it and exports it without the
 * v), otherwise the last vX.Y.Z tag plus "-dev", so a local build never looks
 * like a release. No commit SHA: the operator ruled it out of the name.
 */
fun appVersionName(): String =
    System.getenv("RELEASE_VERSION")?.trim()?.takeIf { it.isNotEmpty() }
        ?: (gitOutput(
            "git", "describe", "--tags", "--abbrev=0", "--match", "v[0-9]*",
            // v2026.07.31 is a date-named revert baseline, not a release.
            "--exclude", "v[0-9][0-9][0-9][0-9].*",
            fallback = "v0.0.0",
        ).removePrefix("v") + "-dev")

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.google.services)
    alias(libs.plugins.sentry)
    // Roborazzi gradle plugin omitted: 1.46.1 needs AGP's removed TestedExtension.
    // The roborazzi *library* (captureRoboImage) works standalone; record mode is
    // driven by the roborazzi.test.record system property set on the test task below.
}

val localProps = Properties().apply {
    val f = rootProject.file("local.properties")
    if (f.exists()) load(f.inputStream())
}

kotlin {
    jvmToolchain(21)
}

val requiredReleaseSigningProps = listOf("KEYSTORE_PATH", "KEYSTORE_PASSWORD", "KEY_ALIAS", "KEY_PASSWORD")
val missingReleaseSigningProps = requiredReleaseSigningProps.filter { localProps.getProperty(it).isNullOrBlank() }
val canSignReleaseApk = missingReleaseSigningProps.isEmpty()
android {
    namespace = "com.tribetails.auntieos"
    // 37 because androidx.core 1.19.0 and androidx.lifecycle 2.11.0 both declare
    // a minimum compileSdk of 37 in their AAR metadata, and `checkDebugAarMetadata`
    // fails the build rather than warning. Raised WITH the dependency bump that
    // required it (#180), not ahead of it.
    //
    // 37.1 (API 37, minor level 1) because Compose 1.13.0 (Compose BOM
    // 2026.11.01: animation, foundation, foundation-layout, ui, ui-tooling,
    // ui-tooling-data) declares a minimum compileSdk of 37.1 in its AAR metadata.
    // Raised with that bump (#2604). The android-37.1 platform is a stable
    // package in Google's SDK repository and AGP installs it when it is missing.
    //
    // compileSdk is which APIs the code may reference. It is NOT targetSdk, which
    // stays 36 below: raising that changes runtime behaviour on device and is its
    // own change with its own testing. Moving them together is how a compile-only
    // bump turns into a behaviour change nobody asked for.
    compileSdk {
        version = release(37) { minorApiLevel = 1 }
    }

    defaultConfig {
        applicationId = "com.tribetails.auntieos"
        minSdk = 26
        targetSdk = 36
        // Derived from git, NOT hardcoded. Three App Distribution releases all
        // shipped as "0.2.0 (2)" with different code and different release
        // notes, so testers could not tell them apart and Android did not treat
        // a new build as an upgrade. A human-incremented number gets forgotten;
        // the commit count cannot be.
        //
        // versionCode must be monotonically increasing for Android to accept an
        // upgrade, which `git rev-list --count` guarantees on a linear history.
        // versionName is the release number (#1061), the same vX.Y.Z the
        // release tags, so a screenshot maps to a release; the tag maps to
        // the commit. It carried the short SHA until 2026-09-30 ("0.2.0-8d59807").
        versionCode = gitCommitCount()
        versionName = appVersionName()

        // GOOGLE_CALENDAR_ID + GOOGLE_SERVICE_ACCOUNT_EMAIL are now SERVER-ONLY
        // config (slice 8). The Google Calendar busy sync runs in the
        // syncGoogleCalendarBusyEvents Cloud Function via Application Default
        // Credentials, so no calendar id or service-account key ships in the APK.
        buildConfigField("String", "SENTRY_DSN", "\"${localProps.getProperty("SENTRY_DSN") ?: project.findProperty("SENTRY_DSN") ?: ""}\"")

        // The Maps SDK authenticates its OWN tile requests on the device, so a
        // public token has to reach the APK; there is no server-proxy option for
        // a basemap the way there is for a geocoding lookup. This is the mobile
        // token, which carries no URL restriction because Mapbox validates those
        // from a browser Referer and answers 403 to Maps SDK requests. The web
        // build gets a different, URL-restricted token.
        //
        // Injected the same way SENTRY_DSN is: local.properties first, then a
        // gradle property (which covers ~/.gradle/gradle.properties and
        // ORG_GRADLE_PROJECT_MAPBOX_PUBLIC_TOKEN), then empty. Empty is a valid
        // build - the maps stay blank exactly as they are today, and nothing
        // else in the app degrades.
        //
        // NOT the same token as MAPBOX_DOWNLOADS_TOKEN in settings.gradle.kts.
        // That one is an `sk.` maven credential that downloads the SDK at build
        // time and cannot authenticate a MapView.
        buildConfigField("String", "MAPBOX_PUBLIC_TOKEN", "\"${localProps.getProperty("MAPBOX_PUBLIC_TOKEN") ?: project.findProperty("MAPBOX_PUBLIC_TOKEN") ?: ""}\"")
    }

    // Release signing, resolved LAZILY.
    //
    // signingConfigs.create runs its action eagerly, so the previous
    // `?: error(...)` fired during CONFIGURATION of any task. That made
    // `./gradlew :app:testDebugUnitTest` fail on every machine without the
    // keystore, including CI, even though debug tests need no signing at all.
    // The android CI job never revealed it because the Mapbox token gate skipped
    // the job first, so one missing secret was hiding another.
    //
    // Now: no keystore means debug still builds and tests, and only an actual
    // release assembly fails, at execution time, naming what is missing.
    val canSignRelease = canSignReleaseApk

    signingConfigs {
        if (canSignRelease) {
            create("release") {
                storeFile = file(localProps.getProperty("KEYSTORE_PATH"))
                storePassword = localProps.getProperty("KEYSTORE_PASSWORD")
                keyAlias = localProps.getProperty("KEY_ALIAS")
                keyPassword = localProps.getProperty("KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            // Null when the keystore is absent. An unsigned release APK is never
            // silently produced: the guard below fails the assemble task.
            signingConfig = if (canSignRelease) signingConfigs.getByName("release") else null

            // Ship only the ABIs real phones use.
            //
            // Twilio Voice and Mapbox each vendor a native library, and without
            // this the release APK carried all four ABIs: measured at 117MB, of
            // which roughly 59MB was x86 and x86_64. Those exist for EMULATORS,
            // and testers install this on hardware, so that was download size
            // the testers paid for and never executed.
            //
            // Scoped to release ONLY, on purpose. Debug keeps all four ABIs so
            // the app still runs on an x86_64 emulator during development,
            // which is where those two are genuinely wanted.
            ndk {
                abiFilters += listOf("arm64-v8a", "armeabi-v7a")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    testOptions {
        unitTests {
            isReturnDefaultValues = true
            isIncludeAndroidResources = true
            all {
                // Roborazzi record mode (plugin omitted under AGP 9).
                //
                // OFF by default. Nothing tracked is written any more: the golden
                // capture test that rewrote visual/android/ went with the visual
                // regression system on 2026-08-18. What survives is a DEBUGGING
                // affordance in two invoice tests, which write the panel they
                // assert on to app/build/reports/roborazzi/ so a human can look at
                // it. Turn it on when you want that picture:
                //   ./gradlew :app:testDebugUnitTest -Proborazzi.record=true
                // Roborazzi compares this property against the literal "true", and
                // captureRoboImage early-returns when no task type is enabled, so
                // "false" makes those tests assert normally and write nothing.
                // A bare `-Proborazzi.record` arrives as "" from Gradle; treat that
                // as opt-in rather than silently doing nothing.
                val recordProp = project.findProperty("roborazzi.record")?.toString()
                val record = when (recordProp) {
                    null -> false
                    "" -> true
                    else -> recordProp.toBoolean()
                }
                it.systemProperty("roborazzi.test.record", record.toString())

                // The unit-test worker's heap, stated here instead of inherited.
                //
                // Nothing set it before, so the worker ran on Gradle's default
                // of 512 MB. `org.gradle.jvmargs` in gradle.properties does not
                // reach it: that sizes the build JVM, not the forked test JVM.
                //
                // Measured 2026-11-14 at 5,755 tests, sampling the worker's class
                // histogram after a forced GC: with the crash-handler leak in
                // AuntieOSApp the 512 MB was full a few minutes in (568 live
                // AuntieOSApp instances) and the run thrashed in GC until it
                // failed or hung. With the leak fixed the same 512 MB passes,
                // and under this 1 GB the retained set ends the run at about
                // 450 MB, which leaves about half of it free.
                // Beside it sit the 2 GB build JVM and the Kotlin daemon, which
                // together still fit a 16 GB machine several times over. If the
                // retained set climbs towards this limit again, look for what
                // is holding Applications before raising the number: the line
                // printed below, and `jcmd <pid> GC.class_histogram` against
                // the "Gradle Test Executor" process, are where to start.
                //
                // The whole suite stays in this one worker (one fork, no
                // forkEvery) on purpose. A second fork pays Robolectric's
                // sandbox startup again and doubles the memory, and forkEvery
                // would only have hidden the leak that #2301 turned out to be.
                // #2787: Robolectric runs OFFLINE, from a jar Gradle fetched.
                //
                // Left alone, Robolectric downloads its Android runtime
                // (android-all-instrumented, about 150 MB) from Maven Central
                // the first time a test needs it, inside the test run, with no
                // retry. On CI that download failed often enough to fail every
                // Robolectric class at MavenArtifactFetcher with no test code
                // involved. Here Gradle resolves the same jar as a dependency
                // (its own retries, and the Gradle cache CI already keeps),
                // copies it to build/robolectric-deps, and the tests read it
                // from there with downloading switched off.
                // `-Probolectric.offline=false` goes back to the download.
                val robolectricOffline = project.findProperty("robolectric.offline")?.toString() != "false"
                if (robolectricOffline) {
                    it.dependsOn("prefetchRobolectricRuntime")
                    it.systemProperty("robolectric.offline", "true")
                    it.systemProperty(
                        "robolectric.dependency.dir",
                        layout.buildDirectory.dir("robolectric-deps").get().asFile.absolutePath,
                    )
                }
                val testTask = it
                testTask.maxHeapSize = "1g"
                testTask.doFirst {
                    val os = ManagementFactory.getOperatingSystemMXBean()
                        as com.sun.management.OperatingSystemMXBean
                    logger.lifecycle(
                        "Unit test worker: heap ${testTask.maxHeapSize}, " +
                            "${testTask.maxParallelForks} fork, on a host with " +
                            "${os.availableProcessors} cores and " +
                            "${os.totalMemorySize / (1024 * 1024)} MB RAM",
                    )
                }
            }
        }
    }


    buildFeatures {
        compose = true
        buildConfig = true
        viewBinding = true
        resValues = true
    }

    packaging {
        resources {
            excludes += "META-INF/DEPENDENCIES"
            excludes += "META-INF/INDEX.LIST"
        }
        jniLibs {
            useLegacyPackaging = false
        }
    }
}

// Verify gRPC version pins at build time. Run: ./gradlew verifyGrpcVersionPins
// See GrpcVersionRegressionTest.kt for the full history of why these versions matter.
tasks.register("verifyGrpcVersionPins") {
    doLast {
        val config = configurations.getByName("debugRuntimeClasspath")
        val resolved = config.resolvedConfiguration.resolvedArtifacts
        val grpcModules = mapOf(
            "grpc-api" to "1.85.1",
            "grpc-core" to "1.62.2",
            "grpc-context" to "1.62.2"
        )
        var failed = false
        grpcModules.forEach { (module, expected) ->
            val actual = resolved
                .firstOrNull { it.moduleVersion.id.module.group == "io.grpc" && it.moduleVersion.id.module.name == module }
                ?.moduleVersion?.id?.version
            if (actual != expected) {
                logger.error("GRPC VERSION VIOLATION: io.grpc:$module expected=$expected actual=${actual ?: "NOT FOUND"}")
                logger.error("  Fix: restore force(\"io.grpc:$module:$expected\") in configurations.all in app/build.gradle.kts")
                failed = true
            }
        }
        check(!failed) { "gRPC version pins violated — see errors above" }
        logger.lifecycle("gRPC version pins OK (grpc-api/core/context all at 1.85.1)")
    }
}

sentry {
    org = "tribetails"
    projectName = "auntieos-admin"
    autoUploadProguardMapping = true
    includeProguardMapping = true
    uploadNativeSymbols = false
    autoUploadNativeSymbols = false
    ignoredBuildTypes = setOf("debug")
}

configurations.all {
    resolutionStrategy {
        force("io.grpc:grpc-api:1.86.0")
        force("io.grpc:grpc-context:1.86.0")
        force("io.grpc:grpc-core:1.86.0")
    }
}

// #2787: the Android runtime Robolectric reads offline (see testOptions above).
val robolectricRuntime: Configuration by configurations.creating {
    isTransitive = false
    isCanBeConsumed = false
}
tasks.register<Sync>("prefetchRobolectricRuntime") {
    from(robolectricRuntime)
    into(layout.buildDirectory.dir("robolectric-deps"))
}

dependencies {
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.lifecycle.runtime.ktx)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.activity.compose)
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.ui)
    implementation(libs.androidx.ui.graphics)
    implementation(libs.androidx.ui.tooling.preview)
    implementation(libs.androidx.material3)
    implementation(libs.androidx.material.icons.extended)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.androidx.constraintlayout)

    // Network
    implementation(libs.retrofit)
    implementation(libs.retrofit.gson)
    implementation(libs.okhttp.logging)
    implementation(libs.gson)

    // Firebase
    implementation(platform(libs.firebase.bom))
    implementation(libs.firebase.messaging)
    implementation(libs.firebase.analytics)
    implementation(libs.firebase.firestore)
    implementation(libs.firebase.storage)
    implementation(libs.firebase.auth)
    implementation(libs.firebase.functions)
    // No App Check dependency (R3 ruling, 2026-09-27,
    // mytribe/docs/O3_APP_CHECK_RULING_2026-07-13.md): this app is
    // sideloaded and will never be in the Play Console, so Play Integrity
    // could never verify a token. Rely on sign-in and the callables' own
    // rate limits instead.

    // Coroutines
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.coroutines.play.services)

    // DataStore (token persistence)
    implementation(libs.datastore.preferences)

    // Chrome Custom Tabs
    implementation(libs.browser)

    // AppCompat
    implementation(libs.appcompat)

    // Twilio Voice SDK
    implementation(libs.twilio.voice)

    // Google Calendar busy sync is server-side (syncGoogleCalendarBusyEvents
    // Cloud Function via ADC); the client-side Calendar API + service-account
    // libraries were removed in slice 8 so no calendar key ships in the APK.

    // Coil for Image Loading
    implementation(libs.coil.compose)
    implementation(libs.coil.svg)

    // Lottie (Compottie)
    implementation(libs.compottie)
    implementation(libs.compottie.dot)

    // Telephoto zoomable image
    implementation(libs.telephoto.coil)

    // Calendar
    implementation(libs.calendar.compose)

    // Media3 / ExoPlayer
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.ui)

    // Cloudinary for Media Upload
    implementation(libs.cloudinary.android)
    implementation(libs.cloudinary.android.download)

    // Camera and Image Handling
    implementation(libs.androidx.camera.camera2)
    implementation(libs.androidx.camera.lifecycle)
    implementation(libs.androidx.camera.view)
    implementation(libs.androidx.exifinterface)

    // Mapbox for Location Tracking and Maps
    implementation(libs.mapbox.maps.android)

    // Location Services
    implementation(libs.google.play.services.location)
    implementation(libs.google.play.services.maps)

    // Sentry
    implementation(libs.sentry.android)

    // Composables (headless primitives — matches web AuntieTheme tokens)
    implementation(libs.composables.core)
    implementation(libs.composables.icons.lucide)

    // Testing
    testImplementation(libs.junit)
    testImplementation(libs.mockk)
    testImplementation(libs.kotlinx.coroutines.test)
    testImplementation(libs.robolectric)
    robolectricRuntime(libs.robolectric.android.all)
    testImplementation(platform(libs.androidx.compose.bom))
    testImplementation(libs.androidx.compose.ui.test.junit4)
    testImplementation(libs.roborazzi)
    testImplementation(libs.roborazzi.compose)
    androidTestImplementation(libs.androidx.test.ext.junit)
    androidTestImplementation(libs.androidx.espresso.core)
    androidTestImplementation(platform(libs.androidx.compose.bom))
    androidTestImplementation(libs.androidx.compose.ui.test.junit4)
    debugImplementation(libs.androidx.ui.tooling)
    debugImplementation(libs.androidx.compose.ui.test.manifest)
}
// Fail LOUD, at execution time, if someone tries to ship a release without the
// keystore. Configuration stays clean so debug and unit tests run anywhere; this
// only trips on an actual release assembly, and it names the missing keys rather
// than emitting an unsigned APK.
if (!canSignReleaseApk) {
    tasks.matching { it.name.startsWith("assemble") && it.name.contains("Release") }.configureEach {
        doFirst {
            error(
                "Cannot assemble a signed release: missing " + missingReleaseSigningProps.joinToString(", ") +
                    " in android/local.properties. Debug builds and unit tests do not need these."
            )
        }
    }
}
