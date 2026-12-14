plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "kr.chilpari.board"
    compileSdk = libs.versions.compileSdk.get().toInt()

    defaultConfig {
        applicationId = "kr.chilpari.board"
        minSdk = libs.versions.minSdk.get().toInt()
        targetSdk = libs.versions.targetSdk.get().toInt()
        versionCode = 1
        versionName = "0.1.0"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    testOptions {
        unitTests.isReturnDefaultValues = true
    }
}

kotlin {
    jvmToolchain(17)
}

dependencies {
    // 외부 의존성은 시험용 JUnit뿐이다(WebView는 시스템 것을 쓴다).
    testImplementation(libs.junit)
    // JVM 시험에서는 android.jar의 org.json이 빈 껍데기라 실제 구현을 시험에만 쓴다(앱에는 플랫폼 것을 쓴다).
    testImplementation(libs.orgjson)
}
