plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val runNumber = (System.getenv("GITHUB_RUN_NUMBER") ?: "1").toInt()

android {
    namespace = "uz.ustozim.app"
    compileSdk = 34

    defaultConfig {
        applicationId = "uz.ustozim.app"
        minSdk = 23
        targetSdk = 34
        versionCode = runNumber
        versionName = "1.0.$runNumber"
    }

    // Doimiy imzo: har yangi versiya eskisining ustidan o'rnatiladi (o'chirish shart emas)
    signingConfigs {
        // Kalit GitHub Secrets'dan olinadi (APP_KEYSTORE_B64, APP_KEYSTORE_PASSWORD).
        // Sirlar hali qo'shilmagan bo'lsa — eski kalit bilan (ilova buzilmasin).
        create("ustozim") {
            val ks = System.getenv("APP_KEYSTORE_FILE")
            val pw = System.getenv("APP_KEYSTORE_PASSWORD")
            if (ks != null && pw != null && file(ks).exists()) {
                storeFile = file(ks); storePassword = pw; keyAlias = "ustozim"; keyPassword = pw
            } else {
                storeFile = file("ustozim-app.keystore"); storePassword = "ustozimapp"; keyAlias = "ustozim"; keyPassword = "ustozimapp"
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfig = signingConfigs.getByName("ustozim")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}
