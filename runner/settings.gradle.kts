rootProject.name = "runner"

pluginManagement {
    repositories {
        gradlePluginPortal()
        mavenCentral()
    }
}

dependencyResolutionManagement {
    repositories {
        mavenCentral()
        google()
        // Android API stubs (android.jar with "Stub!" bodies), the same artifact Suwayomi builds against
        // (pinned to a commit: upstream replaces the jar under the same version, and later ones lack classes we use)
        maven("https://github.com/Suwayomi/Suwayomi-Server/raw/8d4db0594605e6567a39e4537564d9b5e7e90b7e/")
        maven("https://jitpack.io")
    }
}
