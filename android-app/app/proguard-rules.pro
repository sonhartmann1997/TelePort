-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

# WebView / JS Bridge
-keepclassmembers class com.teleport.app.MainActivity$TelePortNativeBridge {
    @android.webkit.JavascriptInterface <methods>;
}
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# TDLib JNI & Kotlin Coroutine Wrappers
-keep class org.drinkless.tdlib.** { *; }
-keep interface org.drinkless.tdlib.** { *; }
-dontwarn org.drinkless.tdlib.**
-keep class io.github.tdlib.** { *; }
-keep interface io.github.tdlib.** { *; }
-dontwarn io.github.tdlib.**

# AndroidX Media3 & Jellyfin Media3 FFmpeg Next-Gen Decoder
-keep class androidx.media3.** { *; }
-keep interface androidx.media3.** { *; }
-dontwarn androidx.media3.**
-keep class org.jellyfin.media3.** { *; }
-keep interface org.jellyfin.media3.** { *; }
-dontwarn org.jellyfin.media3.**

# BouncyCastle Low-Level RFC 7748 (X25519) & RFC 8032 (Ed25519) Primitives
-keep class org.bouncycastle.** { *; }
-keep interface org.bouncycastle.** { *; }
-dontwarn org.bouncycastle.**

# Google Tink (Ed25519 / X25519 on Fire OS 6/7/8)
-keep class com.google.crypto.tink.subtle.X25519** { *; }
-keep class com.google.crypto.tink.subtle.Ed25519Sign** { *; }
-keep class com.google.crypto.tink.subtle.Ed25519Verify** { *; }
-dontwarn com.google.crypto.tink.**

# AndroidX WorkManager & Foreground Service Workers
-keep class androidx.work.** { *; }
-keep interface androidx.work.** { *; }
-keep class * extends androidx.work.Worker
-keep class * extends androidx.work.CoroutineWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
-keep class com.teleport.app.TdLibUploadWorker { *; }
-keep class com.teleport.app.TeleportUploadForegroundService { *; }
