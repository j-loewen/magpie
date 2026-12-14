package io.github.jloewen.magpie

import android.webkit.CookieManager
import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLDecoder

/** Fetches files from the server with the session of the WebView. */
object Downloads {
    data class Info(val name: String, val type: String)

    private val ENCODED_NAME = Regex("""filename\*=UTF-8''([^;]+)""", RegexOption.IGNORE_CASE)
    private val PLAIN_NAME = Regex("""filename="([^"]+)"""", RegexOption.IGNORE_CASE)
    private val NOT_IN_NAMES = Regex("""[/\\:*?"<>|\p{Cntrl}]""")

    /** Only the server's API: the page names the path, so it must not lead anywhere else. */
    fun isAllowed(path: String) = path.startsWith("/api/") && !path.contains("..") && !path.contains('\\')

    /** The file name the server gives in Content-Disposition, or [fallback]. */
    fun fileName(disposition: String?, fallback: String): String {
        val encoded = disposition?.let { ENCODED_NAME.find(it) }?.groupValues?.get(1)
        val plain = disposition?.let { PLAIN_NAME.find(it) }?.groupValues?.get(1)
        return safeName(encoded?.let { URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") } ?: plain ?: fallback, "magpie")
    }

    /** A name without folders or characters that file systems refuse. */
    fun safeName(name: String, fallback: String) = name.replace(NOT_IN_NAMES, "_").trim('.', ' ').ifEmpty { fallback }

    /** Writes the file to [target]. Blocks: not for the main thread. */
    fun fetch(server: String, path: String, fallbackName: String, target: File): Info {
        if (!isAllowed(path)) throw IOException("Not a download: $path")
        val connection = URL(server + path).openConnection() as HttpURLConnection
        try {
            // A redirect could lead to another server, which must not get the session.
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 10_000
            // An export of many notes takes the server a while.
            connection.readTimeout = 5 * 60_000
            CookieManager.getInstance().getCookie(server)?.let { connection.setRequestProperty("Cookie", it) }
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            connection.inputStream.use { input -> target.outputStream().use { input.copyTo(it) } }
            val type = connection.contentType?.substringBefore(';')?.trim()?.ifEmpty { null } ?: "application/octet-stream"
            return Info(fileName(connection.getHeaderField("Content-Disposition"), fallbackName), type)
        } finally {
            connection.disconnect()
        }
    }
}
