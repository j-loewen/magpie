package io.github.jloewen.magpie

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.res.Configuration
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Bundle
import android.view.Gravity
import android.view.View
import android.webkit.CookieManager
import android.webkit.MimeTypeMap
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.addCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.FileProvider
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import org.json.JSONException
import org.json.JSONObject

/**
 * Shows the web app of the user's Magpie server, and does for it what a WebView can't: receive what
 * other apps share, save, open and choose files, and sign in with the system browser. The messages
 * and addresses are described in packages/shared/src/shell.ts.
 */
class MainActivity : ComponentActivity() {
    private val background = Executors.newSingleThreadExecutor()
    private lateinit var prefs: Prefs
    private lateinit var shares: Shares
    private lateinit var server: String
    private var frame: FrameLayout? = null
    private var webView: WebView? = null

    /** The page, once someone is signed in there: it can take shares. */
    private var signedInPage: JavaScriptReplyProxy? = null

    /** While shared files are copied, this activity has to stay: what to do afterwards. */
    private var receiving = 0
    private var afterReceiving: (() -> Unit)? = null

    private var chosenFiles: ValueCallback<Array<Uri>>? = null

    private val chooseFiles =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val data = result.data?.takeIf { result.resultCode == RESULT_OK }
            // Several files come as clip data, a single one sometimes only as data.
            val several = data?.clipData?.let { clip -> List(clip.itemCount) { clip.getItemAt(it).uri } }?.filterNotNull()
            val uris = several?.ifEmpty { null } ?: listOfNotNull(data?.data)
            chosenFiles?.onReceiveValue(uris.toTypedArray().takeIf { it.isNotEmpty() })
            chosenFiles = null
        }

    private val saveFile =
        registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
            val target = result.data?.data?.takeIf { result.resultCode == RESULT_OK }
            if (target != null) background.execute { copyDownload(target) }
        }

    /** Between fetching a file and the user choosing where to save it. */
    private val downloaded get() = File(cacheDir, "download")

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        prefs = Prefs(this)
        shares = Shares(this)
        // Android repeats the last intent when it brings the app back later.
        val isNew = savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0
        if (isNew) receiveShare(intent)
        server = prefs.server ?: return openConnect(failed = false)
        onBackPressedDispatcher.addCallback(this) {
            val view = webView
            if (view?.canGoBack() == true) view.goBack() else moveTaskToBack(true)
        }
        showServer(if (isNew) signInPath(intent) else null)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        receiveShare(intent)
        signInPath(intent)?.let { webView?.loadUrl(server + it) }
    }

    override fun onPause() {
        super.onPause()
        // Or a sign-in just before the app is closed would be lost.
        CookieManager.getInstance().flush()
    }

    override fun onDestroy() {
        super.onDestroy()
        background.shutdown()
        webView?.destroy()
    }

    // ---- The web app ----------------------------------------------------------------------------

    private fun showServer(path: String?) {
        val view = createWebView()
        view.webViewClient = Client()
        view.webChromeClient = Chrome()
        // Links with the `download` attribute, and whatever the WebView can't show.
        view.setDownloadListener { url, _, _, _, _ -> if (Server.origin(url) == server) download(pathOf(Uri.parse(url)), "magpie") }
        connectPage(view)
        webView = view
        frame = showBetweenBars(view)
        applyTheme(prefs.theme ?: Theme(isSystemDark(), getColor(R.color.window)))
        view.loadUrl(server + (path ?: "/"))
    }

    private fun connectPage(view: WebView) {
        // Very old WebViews lack these. The web app then works like in a browser.
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT) || !WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) return
        val info = JSONObject().put("platform", "android").put("version", BuildConfig.VERSION_NAME)
        WebViewCompat.addDocumentStartJavaScript(view, "window.magpieApp = $info;", setOf(server))
        // Only pages from the user's server can send messages.
        WebViewCompat.addWebMessageListener(view, "magpieNative", setOf(server)) { _, message, _, isMainFrame, reply ->
            val data = message.data
            if (!isMainFrame || data == null) return@addWebMessageListener
            try {
                receive(JSONObject(data), reply)
            } catch (_: JSONException) {
                // From a newer server: ignore what this version doesn't understand.
            }
        }
    }

    private fun receive(message: JSONObject, reply: JavaScriptReplyProxy) {
        when (message.getString("type")) {
            "ready" -> {
                signedInPage = reply
                deliverShare()
            }
            "shareTaken" -> shares.taken(message.getString("id"))
            "download" -> download(message.getString("path"), message.getString("name"))
            "saveText" -> saveText(message.getString("name"), message.getString("text"))
            "theme" -> {
                val theme = Theme(message.getBoolean("dark"), parseColor(message.getString("color")) ?: return)
                prefs.saveTheme(theme)
                applyTheme(theme)
            }
        }
    }

    private fun applyTheme(theme: Theme) {
        frame?.setBackgroundColor(theme.color)
        setBarIcons(theme.dark)
    }

    private fun isSystemDark() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES

    private inner class Client : WebViewClient() {
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url
            if (url.path?.startsWith(SHARE_PATH) != true || Server.origin(url.toString()) != server) return null
            val headers = mapOf("Cache-Control" to "no-store")
            val (file, type) = shares.file(url.path!!) ?: return WebResourceResponse("text/plain", null, 404, "Not Found", headers, null)
            return WebResourceResponse(type.ifEmpty { "application/octet-stream" }, null, 200, "OK", headers, file.inputStream())
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url
            if (url.scheme == APP_SCHEME) {
                openAppAddress(url)
                return true
            }
            val origin = Server.origin(url.toString())
            if (origin == server) {
                if (url.path?.startsWith(FILES_PATH) != true) return false
                // "Open" and "Download" of a File note. Shown here, a file would take the place of the app.
                if (url.getQueryParameter("download") != null) download(pathOf(url), "magpie") else openFile(pathOf(url))
                return true
            }
            if (origin != null && request.isForMainFrame && request.isRedirect && url.host == Uri.parse(server).host) {
                // The server moved, e.g. to HTTPS. The channel to the page is tied to the address,
                // so start over with the new one.
                prefs.server = origin
                recreate()
                return true
            }
            openExternal(url)
            return true
        }

        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            // The new page says when it is ready.
            signedInPage = null
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) openConnect(failed = true)
        }

        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            // A reverse proxy whose Magpie is down.
            if (request.isForMainFrame && response.statusCode in 502..504) openConnect(failed = true)
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (Server.origin(error.url) == server) openConnect(failed = true)
        }

        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            // The system takes memory back this way. Without this, it would end the whole app.
            val path = view.url?.removePrefix(server)?.takeIf { it.startsWith("/") }
            signedInPage = null
            frame?.removeAllViews()
            view.destroy()
            showServer(path)
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            chosenFiles?.onReceiveValue(null)
            chosenFiles = callback
            val intent =
                Intent(Intent.ACTION_GET_CONTENT)
                    .addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("*/*")
                    .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            try {
                chooseFiles.launch(intent)
            } catch (_: ActivityNotFoundException) {
                chosenFiles = null
                toast(R.string.no_file_app)
                return false
            }
            return true
        }
    }

    private fun openConnect(failed: Boolean) {
        if (isFinishing) return
        if (receiving > 0) {
            afterReceiving = { openConnect(failed) }
            return
        }
        startActivity(ConnectActivity.intent(this, failed))
        finish()
    }

    private fun openExternal(url: Uri) {
        if (url.scheme !in setOf("http", "https", "mailto")) return
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (_: ActivityNotFoundException) {
            toast(R.string.no_app)
        }
    }

    /** The page opened a magpie:// address. */
    private fun openAppAddress(url: Uri) {
        when (url.host) {
            "change-server" -> openConnect(failed = false)
            "open" -> {
                val target = url.getQueryParameter("url")?.let(Uri::parse)?.takeIf { it.scheme == "https" || it.scheme == "http" } ?: return
                prefs.signInStarted = System.currentTimeMillis()
                try {
                    // The user's browser, with its sign-ins and passkeys, on top of the app.
                    CustomTabsIntent.Builder().build().launchUrl(this, target)
                } catch (_: ActivityNotFoundException) {
                    toast(R.string.no_app)
                }
            }
        }
    }

    /**
     * Where to finish a sign-in, if the intent is the way back from the browser. Only right after
     * the page started one, so that websites can't navigate the app. Whether the code is good is
     * for the server to decide.
     */
    private fun signInPath(intent: Intent): String? {
        val url = intent.data?.takeIf { intent.action == Intent.ACTION_VIEW && it.scheme == APP_SCHEME && it.host == "signed-in" } ?: return null
        val code = url.getQueryParameter("code")?.takeIf(SIGN_IN_CODE::matches) ?: return null
        val started = prefs.signInStarted
        prefs.signInStarted = 0
        if (System.currentTimeMillis() - started !in 0..SIGN_IN_TIME_MS) return null
        return "$SSO_FINISH_PATH?code=$code"
    }

    // ---- Shares ---------------------------------------------------------------------------------

    private fun receiveShare(intent: Intent) {
        val content = Shares.content(intent) ?: return
        receiving++
        val progress = showProgress()
        background.execute {
            val complete = shares.receive(content, intent.type)
            runOnUiThread {
                receiving--
                (progress?.parent as? FrameLayout)?.removeView(progress)
                if (!complete) toast(if (content.files.size > 1) R.string.share_some_failed else R.string.share_failed)
                if (isDestroyed) return@runOnUiThread
                deliverShare()
                if (receiving == 0) afterReceiving?.also { afterReceiving = null }?.invoke()
            }
        }
    }

    /** Large files take a moment to copy. */
    private fun showProgress(): View? {
        val frame = frame ?: return null
        val bar = ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal).apply { isIndeterminate = true }
        frame.addView(bar, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.TOP))
        return bar
    }

    private fun deliverShare() {
        val page = signedInPage ?: return
        shares.pending()?.let(page::postMessage)
    }

    // ---- Files ----------------------------------------------------------------------------------

    private fun pathOf(url: Uri) = (url.encodedPath ?: "/") + (url.encodedQuery?.let { "?$it" } ?: "")

    private fun download(path: String, fallbackName: String) {
        background.execute {
            try {
                val file = Downloads.fetch(server, path, fallbackName, downloaded)
                runOnUiThread { if (!isDestroyed) askWhereToSave(file.name) }
            } catch (_: IOException) {
                runOnUiThread { toast(R.string.download_failed) }
            }
        }
    }

    private fun saveText(name: String, text: String) {
        background.execute {
            try {
                downloaded.writeText(text)
                runOnUiThread { if (!isDestroyed) askWhereToSave(Downloads.safeName(name, "magpie.txt")) }
            } catch (_: IOException) {
                runOnUiThread { toast(R.string.download_failed) }
            }
        }
    }

    /** Shows a file in another app; the WebView can't show PDFs. */
    private fun openFile(path: String) {
        background.execute {
            try {
                // Only the last one is kept. Its name is known after fetching it.
                val folder = File(cacheDir, "open").apply { deleteRecursively() }.apply { mkdirs() }
                val fetched = File(folder, "file")
                val info = Downloads.fetch(server, path, "file", fetched)
                val file = File(folder, info.name)
                if (file != fetched && !fetched.renameTo(file)) throw IOException("Can't rename to $file")
                val uri = FileProvider.getUriForFile(this, "$packageName.files", file)
                runOnUiThread { if (!isDestroyed) view(uri, info, path) }
            } catch (_: IOException) {
                runOnUiThread { toast(R.string.file_failed) }
            }
        }
    }

    private fun view(uri: Uri, info: Downloads.Info, path: String) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, info.type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
        } catch (_: ActivityNotFoundException) {
            // No app for this type: at least let the user save it.
            download(path, info.name)
        }
    }

    private fun askWhereToSave(name: String) {
        // Going by the name, so that Android keeps its ending, also in "Plan (1).pdf".
        val type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(name.substringAfterLast('.', "").lowercase())
        val intent =
            Intent(Intent.ACTION_CREATE_DOCUMENT)
                .addCategory(Intent.CATEGORY_OPENABLE)
                .setType(type ?: "application/octet-stream")
                .putExtra(Intent.EXTRA_TITLE, name)
        try {
            saveFile.launch(intent)
        } catch (_: ActivityNotFoundException) {
            toast(R.string.no_file_app)
        }
    }

    private fun copyDownload(target: Uri) {
        val message =
            try {
                val output = contentResolver.openOutputStream(target, "wt") ?: throw IOException("Can't write $target")
                output.use { out -> downloaded.inputStream().use { it.copyTo(out) } }
                R.string.download_saved
            } catch (_: IOException) {
                R.string.download_failed
            }
        downloaded.delete()
        runOnUiThread { toast(message) }
    }

    private fun toast(text: Int) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()

    companion object {
        // Addresses and paths: see packages/shared/src/shell.ts.
        private const val APP_SCHEME = "magpie"
        private const val SSO_FINISH_PATH = "/sso-finish"
        private const val SHARE_PATH = "/app-share/"
        private const val FILES_PATH = "/api/files/"

        private const val SIGN_IN_TIME_MS = 10 * 60 * 1000L
        private val SIGN_IN_CODE = Regex("[A-Za-z0-9_-]{1,100}")

        private fun parseColor(color: String): Int? =
            try {
                Color.parseColor(color)
            } catch (_: IllegalArgumentException) {
                null
            }
    }
}
