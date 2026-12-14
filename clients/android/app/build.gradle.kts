plugins {
    id("com.android.application")
}

// The released version comes from the git tag: gradlew assembleRelease -PappVersion=1.2.0
val appVersion = (findProperty("appVersion") as String?) ?: "0.0.0"

/** 1.2.3 -> 10203. Pre-releases get the code of their release, which may then replace them. */
fun versionCode(version: String): Int {
    val (major, minor, patch) = version.substringBefore('-').split('.').map { it.toInt() }
    require(minor < 100 && patch < 100) { "Version $version doesn't fit the version code" }
    return maxOf(1, major * 10_000 + minor * 100 + patch)
}

android {
    namespace = "io.github.jloewen.magpie"
    compileSdk = 37

    defaultConfig {
        applicationId = "io.github.jloewen.magpie"
        minSdk = 26
        // From 37 on, reaching a server in the home network needs the ACCESS_LOCAL_NETWORK
        // permission: ask for it on the connect page before raising this.
        targetSdk = 36
        versionCode = versionCode(appVersion)
        versionName = appVersion
    }

    // The connect page, shared with the Windows app.
    sourceSets.getByName("main").assets.directories.add("../../connect")

    buildFeatures.buildConfig = true

    // docs/development.md describes the key. Without it, the release build stays unsigned.
    val keystore = System.getenv("MAGPIE_KEYSTORE")?.takeIf { it.isNotEmpty() }
    if (keystore != null) {
        signingConfigs.create("release") {
            storeFile = file(keystore)
            storePassword = System.getenv("MAGPIE_KEYSTORE_PASSWORD")
            keyAlias = "magpie"
            keyPassword = System.getenv("MAGPIE_KEYSTORE_PASSWORD")
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
            signingConfig = signingConfigs.findByName("release")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("androidx.activity:activity-ktx:1.13.0")
    // Custom Tabs: signing in with the system browser.
    implementation("androidx.browser:browser:1.10.0")
    implementation("androidx.core:core-ktx:1.19.1")
    implementation("androidx.webkit:webkit:1.18.0")
    // QR codes without Google Play services.
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")

    testImplementation("junit:junit:4.13.2")
    // Android's own org.json is only a stub in unit tests.
    testImplementation("org.json:json:20250517")
}
