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
        // Kalit faqat GitHub Secrets'dan olinadi (APP_KEYSTORE_B64, APP_KEYSTORE_PASSWORD)
        create("ustozim") {
            val pw = System.getenv("APP_KEYSTORE_PASSWORD") ?: error("APP_KEYSTORE_PASSWORD sirri yo'q")
            storeFile = file(System.getenv("APP_KEYSTORE_FILE") ?: error("APP_KEYSTORE_B64 sirri yo'q"))
            storePassword = pw; keyAlias = "ustozim"; keyPassword = pw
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
