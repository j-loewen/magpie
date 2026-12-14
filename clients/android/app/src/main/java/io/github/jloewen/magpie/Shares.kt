package io.github.jloewen.magpie

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.core.content.IntentCompat
import java.io.File
import java.io.IOException
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject

/**
 * What other apps shared with Magpie. Files are copied to the cache at once, because Android lets
 * the app read them only for a short time. The share then waits until the web app takes it, also
 * while the user still has to connect or sign in (AppShare in packages/shared/src/shell.ts).
 */
class Shares(private val context: Context) {
    private val prefs = Prefs(context)
    private val folder = File(context.cacheDir, "shares")

    /** What an intent of the share menu holds. */
    data class Content(val title: String?, val text: String?, val files: List<Uri>)

    /**
     * Keeps what was shared. Blocks: not for the main thread. The activity that got the intent must
     * still be there. Returns false if some files couldn't be read.
     */
    fun receive(content: Content, intentType: String?): Boolean {
        dropOld()
        val id = UUID.randomUUID().toString()
        val target = File(folder, id).apply { mkdirs() }
        val files = JSONArray()
        for (uri in content.files) {
            try {
                if (!isForeign(uri, context.packageName)) throw IOException("Not a shared file: $uri")
                val copy = File(target, files.length().toString())
                val input = context.contentResolver.openInputStream(uri) ?: throw IOException("Can't open $uri")
                input.use { from -> copy.outputStream().use { from.copyTo(it) } }
                val type = context.contentResolver.getType(uri) ?: intentType?.takeIf { '*' !in it } ?: ""
                files.put(JSONObject().put("name", fileName(displayName(uri), type)).put("type", type))
            } catch (_: IOException) {
                continue
            } catch (_: RuntimeException) {
                // SecurityException, and whatever else the other app's provider throws.
                continue
            }
        }
        val complete = files.length() == content.files.size
        val share = JSONObject().put("type", "share").put("id", id).put("files", files).put("failed", !complete)
        content.title?.let { share.put("title", it) }
        content.text?.let { share.put("text", it) }
        File(target, INFO).writeText(share.toString())
        prefs.pendingShare = id
        return complete
    }

    /** The share that waits for the web app, as the message for it. */
    fun pending(): String? {
        val id = prefs.pendingShare ?: return null
        return try {
            File(File(folder, id), INFO).readText()
        } catch (_: IOException) {
            // The system may empty the cache.
            prefs.pendingShare = null
            null
        }
    }

    /** The web app has the share. */
    fun taken(id: String) {
        if (!ID.matches(id)) return
        if (prefs.pendingShare == id) prefs.pendingShare = null
        File(folder, id).deleteRecursively()
    }

    /** File and type for a path like /app-share/<id>/0; null if there is none. */
    fun file(path: String): Pair<File, String>? {
        val (id, index) = PATH.matchEntire(path)?.destructured ?: return null
        val share = File(folder, id)
        val file = File(share, index).takeIf { it.isFile } ?: return null
        return try {
            file to JSONObject(File(share, INFO).readText()).getJSONArray("files").getJSONObject(index.toInt()).getString("type")
        } catch (_: Exception) {
            null
        }
    }

    private fun dropOld() {
        val limit = System.currentTimeMillis() - MAX_AGE_MS
        folder.listFiles()?.filter { it.lastModified() < limit }?.forEach { it.deleteRecursively() }
    }

    private fun displayName(uri: Uri): String? =
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            if (cursor.moveToFirst() && !cursor.isNull(0)) cursor.getString(0) else null
        }

    private fun fileName(name: String?, type: String): String {
        val safe = Downloads.safeName(name ?: "", "file")
        if ('.' in safe) return safe
        return MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.let { "$safe.$it" } ?: safe
    }

    companion object {
        private const val INFO = "share.json"
        private const val MAX_AGE_MS = 24 * 60 * 60 * 1000L
        private val ID = Regex("[0-9a-f-]{36}")
        private val PATH = Regex("/app-share/([0-9a-f-]{36})/(\\d{1,4})")

        /** Reads an intent of the share menu; null for other intents and empty shares. */
        fun content(intent: Intent): Content? {
            val files =
                when (intent.action) {
                    Intent.ACTION_SEND -> listOfNotNull(IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java))
                    Intent.ACTION_SEND_MULTIPLE -> IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.filterNotNull() ?: emptyList()
                    else -> return null
                }
            val title = (intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT) ?: intent.getCharSequenceExtra(Intent.EXTRA_TITLE))?.toString()?.ifBlank { null }
            val text = intent.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.ifBlank { null }
            return Content(title, text, files).takeIf { title != null || text != null || files.isNotEmpty() }
        }

        /**
         * Only what other apps provide. With a file path or an address of Magpie itself, another
         * app could make Magpie upload its own private files, such as the session.
         */
        fun isForeign(uri: Uri, ownPackage: String) = isForeign(uri.scheme, uri.authority, ownPackage)

        fun isForeign(scheme: String?, authority: String?, ownPackage: String): Boolean {
            // "10@com.example.files" names the Android user, too.
            val provider = authority?.substringAfterLast('@') ?: return false
            return scheme == "content" && provider != ownPackage && !provider.startsWith("$ownPackage.")
        }
    }
}
