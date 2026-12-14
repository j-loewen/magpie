package io.github.jloewen.magpie

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewAssetLoader
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.concurrent.Executors
import org.json.JSONObject

/** Asks for the server: shows the page in clients/connect, shared with the Windows app. */
class ConnectActivity : ComponentActivity() {
    private val background = Executors.newSingleThreadExecutor()
    private var answerScan: ((JSONObject) -> Unit)? = null

    private val scan =
        registerForActivityResult(ScanContract()) { result ->
            answerScan?.invoke(JSONObject().apply { result.contents?.let { put("address", it) } })
            answerScan = null
        }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            // Before 2020: too old for the web app as well.
            Toast.makeText(this, R.string.old_webview, Toast.LENGTH_LONG).show()
            finish()
            return
        }
        val webView = createWebView()
        showBetweenBars(webView)

        // Serves the bundled files under an address of their own, which nothing else can use.
        val assets = WebViewAssetLoader.Builder().addPathHandler("/", WebViewAssetLoader.AssetsPathHandler(this)).build()
        webView.webViewClient =
            object : WebViewClient() {
                override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = assets.shouldInterceptRequest(request.url)

                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

                override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                    recreate()
                    return true
                }
            }
        WebViewCompat.addWebMessageListener(webView, "magpieConnect", setOf(ORIGIN)) { _, message, _, isMainFrame, reply ->
            val data = message.data
            if (isMainFrame && data != null) answer(JSONObject(data), reply)
        }
        webView.loadUrl("$ORIGIN/index.html")
    }

    override fun onDestroy() {
        super.onDestroy()
        background.shutdownNow()
    }

    private fun answer(request: JSONObject, reply: JavaScriptReplyProxy) {
        fun send(result: JSONObject) = reply.postMessage(JSONObject().put("id", request.getInt("id")).put("result", result).toString())
        when (request.getString("name")) {
            "state" ->
                send(
                    JSONObject()
                        .put("platform", "android")
                        .put("server", Prefs(this).server ?: JSONObject.NULL)
                        .put("failed", intent.getBooleanExtra(EXTRA_FAILED, false)),
                )
            "connect" -> {
                val address = request.getJSONObject("args").getString("address")
                background.execute {
                    val result = Server.find(address)
                    runOnUiThread {
                        if (isFinishing || isDestroyed) return@runOnUiThread
                        when (result) {
                            is Server.Result.Found -> open(result.server)
                            is Server.Result.Failed -> send(JSONObject().put("ok", false).put("error", result.error.code))
                        }
                    }
                }
            }
            "scan" -> {
                answerScan = ::send
                scan.launch(
                    ScanOptions()
                        .setCaptureActivity(ScanActivity::class.java)
                        .setDesiredBarcodeFormats(ScanOptions.QR_CODE)
                        .setPrompt(getString(R.string.scan_prompt))
                        .setBeepEnabled(false)
                        .setOrientationLocked(false),
                )
            }
        }
    }

    private fun open(server: String) {
        Prefs(this).server = server
        startActivity(Intent(this, MainActivity::class.java))
        finish()
    }

    companion object {
        private const val ORIGIN = "https://${WebViewAssetLoader.DEFAULT_DOMAIN}"
        private const val EXTRA_FAILED = "failed"

        /** [failed]: the saved server can't be reached. */
        fun intent(context: Context, failed: Boolean): Intent = Intent(context, ConnectActivity::class.java).putExtra(EXTRA_FAILED, failed)
    }
}
