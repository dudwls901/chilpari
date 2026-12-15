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
        versionCode = libs.versions.versionCode.get().toInt()
        versionName = libs.versions.versionName.get()
    }

    // 릴리스 서명(#70): 값이 모두 있을 때만 서명하고, 없으면 서명하지 않은 APK를 만든다(CI 디버그·로컬 빌드는 비밀이 필요 없다).
    // 값은 Gradle 속성(환경변수 ORG_GRADLE_PROJECT_*)으로만 받고, 로그에 찍지 않는다.
    val signingKeys = listOf("chilpariKeystoreFile", "chilpariKeystorePassword", "chilpariKeyAlias", "chilpariKeyPassword")
    val signingValues = signingKeys.associateWith { providers.gradleProperty(it).orNull?.takeIf { v -> v.isNotEmpty() } }
    val signingPresent = signingValues.values.count { it != null }
    if (signingPresent != 0 && signingPresent != signingKeys.size) {
        throw GradleException("릴리스 서명 속성은 모두 있거나 모두 없어야 한다(빠진 것: " +
            signingValues.filterValues { it == null }.keys.joinToString() + ")")
    }
    val releaseSigning = signingPresent == signingKeys.size

    if (releaseSigning) {
        signingConfigs {
            create("release") {
                storeFile = file(signingValues.getValue("chilpariKeystoreFile")!!)
                storePassword = signingValues.getValue("chilpariKeystorePassword")
                keyAlias = signingValues.getValue("chilpariKeyAlias")
                keyPassword = signingValues.getValue("chilpariKeyPassword")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (releaseSigning) signingConfig = signingConfigs.getByName("release")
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
