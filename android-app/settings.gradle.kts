pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}

dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        exclusiveContent {
            forRepository {
                maven {
                    url = uri("https://jitpack.io")
                }
            }
            filter {
                includeVersion(
                    "com.github.TeamNewPipe",
                    "NewPipeExtractor",
                    "6ce85c1af05bbb854bae73f8936fd9f75bb8f9e1" // v0.27.1
                )
                includeVersion(
                    "com.github.TeamNewPipe",
                    "nanojson",
                    "e9d656ddb49a412a5a0a5d5ef20ca7ef09549996"
                )
            }
        }
    }
}

rootProject.name = "TelePortApp"
include(":app")
