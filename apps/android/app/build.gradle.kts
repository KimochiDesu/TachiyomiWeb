import java.util.Properties

plugins {
    id("com.android.application")
}

// release signing key: made by build.mjs in signing/ (kept out of git); without it the debug key is used
val signingProps = Properties().apply {
    val f = rootProject.file("signing/keystore.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// the app's version is the project's (package.json), which is also the GitHub release tag
val appVersion: String = Regex("\"version\"\\s*:\\s*\"([0-9.]+)\"")
    .find(rootProject.file("../../package.json").readText())!!.groupValues[1]
val appVersionCode = appVersion.split(".").map { it.toInt() }.let { (it.getOrElse(0) { 0 } * 10000) + (it.getOrElse(1) { 0 } * 100) + it.getOrElse(2) { 0 } }

android {
    namespace = "cloud.k1mochi.tachiyomiweb"
    compileSdk = 36

    defaultConfig {
        applicationId = "cloud.k1mochi.tachiyomiweb"
        minSdk = 26
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersion
    }

    signingConfigs {
        create("release") {
            if (!signingProps.isEmpty) {
                storeFile = rootProject.file(signingProps.getProperty("storeFile"))
                storePassword = signingProps.getProperty("storePassword")
                keyAlias = signingProps.getProperty("keyAlias")
                keyPassword = signingProps.getProperty("keyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName(if (signingProps.isEmpty) "debug" else "release")
        }
    }

    buildFeatures {
        buildConfig = true
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}
