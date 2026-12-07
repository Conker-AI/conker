import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Two switches, both off unless a build asks for them on the command line (native/README.md):
// conkerTestDouble      the emulator smoke test: plain http allowed, and a package name and label
//                       of its own so it can never be taken for the real app.
// conkerLocalDebugKey   sign the release build with this machine's Android debug key, for a
//                       build you install on your own phone. Not a key to publish anything with.
val testDouble = findProperty("conkerTestDouble") == "true"
val localDebugKey = findProperty("conkerLocalDebugKey") == "true"

android {
    compileSdk = 37
    namespace = "io.github.conkerai.conker"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        manifestPlaceholders["appLabel"] = "Conker"
        applicationId = "io.github.conkerai.conker"
        minSdk = 24
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    buildTypes {
        getByName("debug") {
            // Conker's shell loads no dev server, so plain http stays off in debug builds too.
            // Only the emulator smoke test turns it on (native/README.md, "Test double").
            manifestPlaceholders["usesCleartextTraffic"] = testDouble.toString()
            // On one line with its `if`: the Tauri CLI deletes a line in this block that starts
            // with `applicationIdSuffix =` (it keeps that setting in tauri.conf.json, for every
            // debug build; here only the test double gets one).
            if (testDouble) applicationIdSuffix = ".testdouble"
            if (testDouble) manifestPlaceholders["appLabel"] = "Conker TEST"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            // Without this the release APK comes out unsigned and Android will not install it.
            // The debug key is the one the Android tools keep in ~/.android; nothing about it
            // lives in this repository.
            if (localDebugKey) {
                signingConfig = signingConfigs.getByName("debug")
            }
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
