import groovy.json.JsonSlurper

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// 버전은 데스크톱 앱과 하나로: desktop/package.json 의 version (예: 0.4.0 → versionCode 400)
val siloVersion: String = (JsonSlurper().parse(rootProject.file("../desktop/package.json")) as Map<*, *>)["version"] as String
// 테스트 앱(Silo Test): CI가 scripts/make-test.mjs 로 버전을 0.5.24-test.168 꼴로 바꿔 둠. 정식 앱과 따로 깔리게 이름·패키지가 다르다
val testBuild: Int? = siloVersion.substringAfter("-test.", "").toIntOrNull()
val siloVersionCode: Int = testBuild ?: siloVersion.split(".").map { it.toInt() }.let { (a, b, c) -> a * 10000 + b * 100 + c }

// 서명: GitHub Actions 비밀 값(SILO_KEYSTORE_*)이 있으면 그 키로, 없으면 디버그 키 (내 컴퓨터에서 시험용)
val ksFile = System.getenv("SILO_KEYSTORE_FILE")

android {
    namespace = "org.silo.tablet"
    compileSdk = 35

    defaultConfig {
        applicationId = if (testBuild != null) "org.silo.tablet.test" else "org.silo.tablet"
        minSdk = 29 // 안드로이드 10
        targetSdk = 35
        versionCode = siloVersionCode
        versionName = siloVersion
        manifestPlaceholders["appLabel"] = if (testBuild != null) "Silo Test" else "Silo"
        // 새 버전을 찾는 릴리스와 APK 파일 이름 앞부분 (Updater.kt)
        buildConfigField("String", "UPDATE_RELEASE", if (testBuild != null) "\"tags/silo-test\"" else "\"latest\"")
        buildConfigField("String", "APK_PREFIX", if (testBuild != null) "\"Silo-Test-\"" else "\"Silo-\"")
    }

    signingConfigs {
        if (ksFile != null) {
            create("release") {
                storeFile = file(ksFile)
                storePassword = System.getenv("SILO_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("SILO_KEY_ALIAS")
                keyPassword = System.getenv("SILO_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = if (ksFile != null) signingConfigs.getByName("release") else signingConfigs.getByName("debug")
        }
    }

    // 모든 플랫폼이 같이 쓰는 앱 코드(../app)를 그대로 assets 로 (테스트 예시 쪽 이미지는 빼고)
    sourceSets["main"].assets.srcDir(rootProject.file("../app"))
    androidResources {
        ignoreAssetsPattern = "!samples:!.DS_Store:!*.md"
    }

    buildFeatures { buildConfig = true }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.webkit:webkit:1.12.1")
    implementation("androidx.core:core:1.13.1")
}
