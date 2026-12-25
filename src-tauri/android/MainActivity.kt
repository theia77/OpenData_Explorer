package io.github.theia77.opendataexplorer

import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.os.Bundle
import android.view.View
import android.webkit.JavascriptInterface
import android.webkit.WebView
import androidx.annotation.Keep
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread

/**
 * Takes the place of the activity `tauri android init` writes (see .github/workflows/apps.yml).
 * From Android 15 an app is drawn under the status bar, the navigation bar and the keyboard: this keeps the page clear of them.
 * It also fetches a newer version of the app when the page asks (src/app/update.ts).
 */
class MainActivity : TauriActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { view, insets ->
      val taken = insets.getInsets(
        WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime()
      )
      view.setPadding(taken.left, taken.top, taken.right, taken.bottom)
      WindowInsetsCompat.CONSUMED
    }
    paintBars()
  }

  override fun onWebViewCreate(webView: WebView) {
    webView.addJavascriptInterface(Update(this), "OdxUpdate")
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    paintBars()
  }

  /** The strips behind the bars, in the colours of the app's header (src/ui/styles/tokens.css), with icons that show on them. */
  private fun paintBars() {
    val dark = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    findViewById<View>(android.R.id.content).setBackgroundColor(Color.parseColor(if (dark) "#252423" else "#FFFFFF"))
    WindowCompat.getInsetsController(window, window.decorView).apply {
      isAppearanceLightStatusBars = !dark
      isAppearanceLightNavigationBars = !dark
    }
  }
}

/**
 * Downloads a released version and hands it to Android, which asks the person and refuses an app that is not signed
 * with the same key as this one. The page only says which version: the address is fixed here.
 */
@Keep
class Update(private val activity: MainActivity) {
  @Volatile private var state = "failed"
  @Volatile private var newest = "failed"

  init {
    // The one this app was installed from is of no more use.
    val own = activity.packageManager.getPackageInfo(activity.packageName, 0).versionName
    if (own != null) file(own).delete()
  }

  private fun file(version: String) = File(activity.cacheDir, "update-$version.apk")

  private fun valid(version: String) = Regex("""\d+\.\d+\.\d+""").matches(version)

  @JavascriptInterface
  fun newest(): String = newest

  /** The page of the newest version is found by a redirect to it: .../releases/tag/v1.2.3 */
  @JavascriptInterface
  fun check() {
    newest = ""
    thread {
      newest = try {
        val connection = URL("https://github.com/theia77/OpenData_Explorer/releases/latest").openConnection() as HttpURLConnection
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 15_000
        connection.readTimeout = 15_000
        try {
          val version = connection.getHeaderField("Location")?.substringAfterLast("/v", "") ?: ""
          if (valid(version)) version else "failed"
        } finally {
          connection.disconnect()
        }
      } catch (e: IOException) {
        "failed"
      }
    }
  }

  @JavascriptInterface
  fun state(): String = state

  @JavascriptInterface
  fun download(version: String) {
    if (!valid(version)) { state = "failed"; return }
    val target = file(version)
    if (target.exists()) { state = "ready"; return }
    state = "0"
    thread {
      val part = File(activity.cacheDir, "update.part")
      state = try {
        fetch(URL("https://github.com/theia77/OpenData_Explorer/releases/download/v$version/OpenData-Explorer-Android.apk"), part)
        if (part.renameTo(target)) "ready" else "failed"
      } catch (e: IOException) {
        part.delete()
        "failed"
      }
    }
  }

  private fun fetch(from: URL, to: File) {
    val connection = from.openConnection() as HttpURLConnection
    connection.connectTimeout = 15_000
    connection.readTimeout = 30_000
    try {
      if (connection.responseCode != 200) throw IOException("The server answered ${connection.responseCode}")
      val size = connection.contentLengthLong
      var got = 0L
      connection.inputStream.use { input ->
        to.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            val n = input.read(buffer)
            if (n < 0) break
            output.write(buffer, 0, n)
            got += n
            if (size > 0) state = minOf(99L, got * 100 / size).toString()
          }
        }
      }
      if (size > 0 && got != size) throw IOException("The download was cut short")
    } finally {
      connection.disconnect()
    }
  }

  @JavascriptInterface
  fun install(version: String) {
    if (!valid(version) || !file(version).exists()) return
    val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", file(version))
    activity.runOnUiThread {
      activity.startActivity(
        Intent(Intent.ACTION_VIEW)
          .setDataAndType(uri, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      )
    }
  }
}
