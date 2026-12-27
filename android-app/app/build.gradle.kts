plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val appVersionName = (System.getenv("APK_VERSION_NAME") ?: "1.0.0").trim().ifEmpty { "1.0.0" }
val appVersionCode = (System.getenv("APK_VERSION_CODE") ?: "100").toIntOrNull() ?: 100

val keystorePath = System.getenv("KEYSTORE_FILE")?.trim().orEmpty()
val keystorePass = System.getenv("KEYSTORE_PASSWORD")?.trim().orEmpty()
val keyAliasEnv = System.getenv("KEY_ALIAS")?.trim().orEmpty()
val keyPass = System.getenv("KEY_PASSWORD")?.trim().orEmpty()
val hasReleaseSigning = keystorePath.isNotEmpty() && keystorePass.isNotEmpty() && keyAliasEnv.isNotEmpty() && keyPass.isNotEmpty() && file(keystorePath).exists()
val requireReleaseSigning = findProperty("requireReleaseSigning")?.toString()?.equals("true", ignoreCase = true) == true
val allowUnsignedRelease = findProperty("allowUnsignedRelease")?.toString()?.equals("true", ignoreCase = true) == true
if (!hasReleaseSigning && requireReleaseSigning) {
    throw GradleException("Release-Signing erforderlich (-PrequireReleaseSigning=true), aber KEYSTORE_FILE/KEYSTORE_PASSWORD/KEY_ALIAS/KEY_PASSWORD fehlen oder Keystore existiert nicht.")
}
gradle.taskGraph.whenReady {
    val requestsReleaseTask = allTasks.any { task ->
        task.project == project && task.name.contains("Release", ignoreCase = false)
    }
    if (requestsReleaseTask && !hasReleaseSigning && !allowUnsignedRelease) {
        throw GradleException(
            "Release-Build blockiert: Release-Keystore-Konfiguration (KEYSTORE_FILE, KEYSTORE_PASSWORD, KEY_ALIAS, KEY_PASSWORD) fehlt oder existiert nicht. " +
                "Stiller Debug-Signing-Fallback ist deaktiviert. Nutze für Debug-Tests 'assembleDebug' oder explizit '-PallowUnsignedRelease=true' für unsignierte lokale Test-Builds."
        )
    }
}

android {
    namespace = "com.teleport.app"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.teleport.app"
        minSdk = 24
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersionName
        val buildTimestampMs = (System.getenv("BUILD_TIMESTAMP_MS")?.trim()?.toLongOrNull()
            ?: System.currentTimeMillis())
        buildConfigField("long", "BUILD_TIMESTAMP_MS", "${buildTimestampMs}L")
    }

    buildFeatures {
        buildConfig = true
    }

    signingConfigs {
        if (hasReleaseSigning) {
            create("release") {
                storeFile = file(keystorePath)
                storePassword = keystorePass
                keyAlias = keyAliasEnv
                keyPassword = keyPass
            }
        }
    }

    buildTypes {
        debug {
            applicationIdSuffix = ""
            isMinifyEnabled = false
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
        resources {
            excludes += setOf("/META-INF/{AL2.0,LGPL2.1}")
        }
    }
}

val media3Version = "1.9.4"

dependencies {
    implementation("androidx.core:core-ktx:1.13.1")
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.sqlite:sqlite-ktx:2.4.0")
    implementation("net.zetetic:sqlcipher-android:4.6.1")
    implementation("androidx.media3:media3-datasource:$media3Version")
    implementation("androidx.media3:media3-common:$media3Version")
    implementation("androidx.media3:media3-exoplayer:$media3Version")
    implementation("androidx.media3:media3-ui:$media3Version")
    implementation("androidx.media3:media3-session:$media3Version")
    implementation("org.jellyfin.media3:media3-ffmpeg-decoder:1.9.0+1")
    implementation("androidx.work:work-runtime-ktx:2.10.0")
    implementation("com.google.zxing:core:3.5.3")
    implementation("com.google.crypto.tink:tink-android:1.15.0")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("io.coil-kt:coil:2.7.0")
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-android:1.9.0")
    implementation("io.github.tdlib-android:core:0.1.4")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.conscrypt:conscrypt-openjdk-uber:2.5.2")
}
