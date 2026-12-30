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
        // 공개 학교 목록 서비스 주소(spec-board-pairing 8-2a). 값은 저장소 한 곳(server/Directory.js의 DIRECTORY_URL)에서만 읽는다.
        // Gradle 속성 chilpariDirectoryUrl이 있으면 그것이 우선한다(시험·가짜 목록용). 둘 다 없으면 빈 값이고 앱은 '목록 준비 안 됨'을 보인다.
        buildConfigField("String", "DIRECTORY_URL", "\"" + directoryUrl() + "\"")
        // 화면 코드 공개 페이지 주소(docs/design-auto-update.md 7장). 값은 저장소 한 곳(server/ScreenUpdate.js의 SCREEN_PAGE_URL)에서만 읽는다.
        // WebView가 이 주소 아래 /api…를 하위 자원으로만 받는다(ScreenResourcePolicy). Gradle 속성 chilpariScreenPageUrl이 우선(시험용).
        buildConfigField("String", "SCREEN_PAGE_URL", "\"" + screenPageUrl() + "\"")
    }

    buildFeatures {
        buildConfig = true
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
        // 앱 업데이트 시험(에뮬레이터, tools/android/update-e2e.sh): debug 빌드만 가짜 최신판 폴더(이 Mac의 루프백)를 볼 수 있다.
        // 속성이 없으면 빈 값이고 앱은 ReleaseSource.BASE_URL(공개 GitHub Release)을 쓴다. release는 늘 빈 값.
        debug {
            buildConfigField("String", "RELEASE_BASE_OVERRIDE", "\"" + releaseBaseOverride() + "\"")
        }
        release {
            isMinifyEnabled = false
            if (releaseSigning) signingConfig = signingConfigs.getByName("release")
            buildConfigField("String", "RELEASE_BASE_OVERRIDE", "\"\"")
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

// 앱 업데이트 시험(에뮬레이터, tools/android/update-e2e.sh)에서 '새 판' debug APK를 만들 때만 판 번호를 바꾼다. release는 건드리지 않는다.
androidComponents {
    onVariants(selector().withBuildType("debug")) { variant ->
        val code = testVersionCode()
        val name = testVersionName()
        variant.outputs.forEach { out ->
            if (code != null) out.versionCode.set(code)
            if (name != null) out.versionName.set(name)
        }
    }
}

dependencies {
    // 앱 의존성은 QR 만들기(qrcodegen, MIT) 하나뿐이다(WebView는 시스템 것을 쓴다). 고지: android/NOTICE.md
    implementation(libs.qrcodegen)
    testImplementation(libs.junit)
    // JVM 시험에서는 android.jar의 org.json이 빈 껍데기라 실제 구현을 시험에만 쓴다(앱에는 플랫폼 것을 쓴다).
    testImplementation(libs.orgjson)
}

/** 시험용 앱 판(업데이트 시험에서 '새 판' debug APK를 만들 때만, 속성 chilpariTestVersionCode). 숫자가 아니면 빌드를 멈춘다. */
fun testVersionCode(): Int? = providers.gradleProperty("chilpariTestVersionCode").orNull?.trim()?.takeIf { it.isNotEmpty() }?.let {
    it.toIntOrNull()?.takeIf { v -> v > 0 } ?: throw GradleException("chilpariTestVersionCode는 양의 정수여야 한다")
}

fun testVersionName(): String? = providers.gradleProperty("chilpariTestVersionName").orNull?.trim()?.takeIf { it.isNotEmpty() }?.also {
    if (!Regex("""^\d{1,4}\.\d{1,4}\.\d{1,4}$""").matches(it)) throw GradleException("chilpariTestVersionName은 0.0.0 모양이어야 한다")
}

/** 업데이트 시험의 가짜 최신판 폴더. 이 Mac의 루프백(adb reverse)만 받는다. */
fun releaseBaseOverride(): String {
    val v = providers.gradleProperty("chilpariReleaseBaseUrl").orNull?.trim().orEmpty()
    if (v.isNotEmpty() && !Regex("""^http://127\.0\.0\.1:[0-9]{2,5}/$""").matches(v)) throw GradleException("chilpariReleaseBaseUrl은 http://127.0.0.1:<포트>/ 모양이어야 한다")
    return v
}

/** server/Directory.js의 `DIRECTORY_URL` 상수(8-2a). 속성 chilpariDirectoryUrl이 우선. 따옴표·역슬래시가 든 값은 받지 않는다. */
fun directoryUrl(): String {
    val override = providers.gradleProperty("chilpariDirectoryUrl").orNull?.trim()
    val fromFile = rootProject.file("../server/Directory.js").takeIf { it.isFile }?.readText()?.let { text ->
        // 줄 맨 앞의 `const` 선언만 읽는다(주석 속 예시 `DIRECTORY_URL = '<주소>'`를 잡지 않게)
        Regex("""(?m)^const DIRECTORY_URL\s*=\s*'([^']*)';""").find(text)?.groupValues?.get(1)
    }
    val value = (override?.takeIf { it.isNotEmpty() } ?: fromFile ?: "").trim()
    if (value.isNotEmpty() && !Regex("""^https://script\.google\.com/macros/s/[A-Za-z0-9_-]+/exec$""").matches(value) && override.isNullOrEmpty()) throw GradleException("server/Directory.js의 DIRECTORY_URL이 웹앱 주소 모양이 아니다: 빈 값이거나 https://script.google.com/macros/s/…/exec")
    if (value.any { it == '"' || it == '\\' || it == '$' || it.isWhitespace() }) throw GradleException("목록 서비스 주소에 쓸 수 없는 글자가 있다")
    return value
}

/** server/ScreenUpdate.js의 `SCREEN_PAGE_URL` 상수. 속성 chilpariScreenPageUrl이 우선. https 폴더 주소(…/)가 아니면 빌드를 멈춘다. */
fun screenPageUrl(): String {
    val override = providers.gradleProperty("chilpariScreenPageUrl").orNull?.trim()
    val fromFile = rootProject.file("../server/ScreenUpdate.js").takeIf { it.isFile }?.readText()?.let { text ->
        Regex("""(?m)^const SCREEN_PAGE_URL = '([^']*)';""").find(text)?.groupValues?.get(1)
    }
    val value = (override?.takeIf { it.isNotEmpty() } ?: fromFile ?: "").trim()
    if (value.isNotEmpty() && !Regex("""^https://[a-z0-9.-]+(/[A-Za-z0-9._-]+)*/$""").matches(value)) throw GradleException("화면 코드 공개 페이지 주소가 https 폴더 주소(…/) 모양이 아니다")
    return value
}
