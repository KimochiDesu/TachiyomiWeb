// Tachiyomi Web extension runner: loads Tachiyomi/Mihon extension jars and serves them over a local HTTP API.
plugins {
    kotlin("jvm") version "2.4.21"
    kotlin("plugin.serialization") version "2.4.21"
    application
}

group = "tachiyomiweb"
version = "1.0.0"

kotlin {
    jvmToolchain(21)
}

java {
    toolchain { languageVersion.set(JavaLanguageVersion.of(21)) }
}

dependencies {
    // Libraries Tachiyomi extensions are compiled against (provided by the app at runtime)
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-core:1.11.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json-okio:1.13.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-protobuf:1.13.0")
    implementation("com.squareup.okhttp3:okhttp:5.5.1")
    implementation("com.squareup.okhttp3:okhttp-brotli:5.5.1")
    implementation("com.squareup.okhttp3:okhttp-zstd:5.5.1")
    implementation("com.squareup.okio:okio:3.18.2")
    implementation("org.jsoup:jsoup:1.24.1")
    implementation("io.reactivex:rxjava:1.3.8")
    implementation("com.github.mihonapp:injekt:91edab2317")
    implementation("org.glassfish:javax.el:3.0.1-b12")

    // JavaScript engine behind app.cash.quickjs.QuickJs (sandboxed: no Java access)
    implementation("org.mozilla:rhino:1.9.2")

    // Image codecs the JDK lacks (WebP decode, better JPEG), used by the android.graphics stand-ins
    implementation("com.twelvemonkeys.imageio:imageio-webp:3.15.3")
    implementation("com.twelvemonkeys.imageio:imageio-jpeg:3.15.3")

    // Used by the Android compatibility classes (from Suwayomi's AndroidCompat)
    implementation("xmlpull:xmlpull:1.1.3.4a")
    implementation("net.sf.kxml:kxml2:2.3.0")
    implementation("com.ibm.icu:icu4j:79.1")
    implementation("com.fasterxml.jackson.core:jackson-annotations:2.19.2")
    implementation("org.slf4j:slf4j-api:2.0.20")
    implementation("org.slf4j:slf4j-simple:2.0.20")
    compileOnly("androidx.annotation:annotation-jvm:1.11.0")
    implementation("com.github.gpanther:java-nat-sort:natural-comparator-1.1")

    // Aniyomi anime extensions ship as APKs: check their signature, read their manifest, turn their dex into a jar
    implementation("com.android.tools.build:apksig:8.7.3")
    implementation("net.dongliu:apk-parser:2.6.10")
    implementation("de.femtopedia.dex2jar:dex-translator:2.4.39")
    implementation("de.femtopedia.dex2jar:dex-tools:2.4.39")
    implementation("org.ow2.asm:asm:9.11.1")
    // a local web server some anime extensions start (extensions-lib 17's HttpServer)
    implementation("org.nanohttpd:nanohttpd:2.3.1")
    // Android API stubs; our own android.* classes in this project take precedence on the classpath
    implementation("com.github.Suwayomi:android-jar:1.0.0")
}

application {
    mainClass.set("tachiyomiweb.runner.MainKt")
    applicationName = "runner"
}

tasks.withType<org.jetbrains.kotlin.gradle.tasks.KotlinCompile>().configureEach {
    compilerOptions {
        freeCompilerArgs.addAll("-Xjvm-default=all-compatibility", "-opt-in=kotlin.RequiresOptIn")
    }
}

// Write the runtime classpath in order (runner first, so its android.* classes win over the stubs).
val writeClasspath by tasks.registering {
    dependsOn(tasks.named("installDist"))
    doLast {
        val lib = layout.buildDirectory.dir("install/runner/lib").get().asFile
        val runnerJar = lib.listFiles()!!.first { it.name.startsWith("runner-") }
        val others = lib.listFiles()!!.filter { it != runnerJar }.sortedBy { it.name }.filterNot { it.name.startsWith("android-jar") }
        val stubs = lib.listFiles()!!.filter { it.name.startsWith("android-jar") }
        val order = listOf(runnerJar) + others + stubs
        File(lib.parentFile, "classpath.txt").writeText(order.joinToString("\n") { "lib/" + it.name })
    }
}
tasks.named("build") { finalizedBy(writeClasspath) }
