package io.github.jloewen.magpie

import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.IDN
import java.net.URL
import javax.net.ssl.SSLHandshakeException
import javax.net.ssl.SSLPeerUnverifiedException
import org.json.JSONException
import org.json.JSONObject

/**
 * The address of the Magpie server: reading what the user typed and checking who answers there.
 * The Windows app does the same (server.rs); both are tested with clients/address-cases.json.
 */
object Server {
    /** Why an address can't be used. The codes are keys of TEXT.errors in clients/connect/connect.js. */
    enum class Error(val code: String) {
        INVALID("invalid"),
        UNREACHABLE("unreachable"),
        CERTIFICATE("certificate"),
        NOT_MAGPIE("not_magpie"),
    }

    sealed interface Result {
        data class Found(val server: String) : Result

        data class Failed(val error: Error) : Result
    }

    // Scheme, sign-in (left out), host, port, the rest (left out).
    private val ADDRESS = Regex("""(https?)://(?:[^/?#@]*@)?(\[[0-9a-f:.]+]|[^\s/:?#@\[\]<>"%\\^|`{}]+)(?::(\d{1,5}))?(?:[/?#].*)?""", RegexOption.IGNORE_CASE)

    private const val MAX_BODY = 64 * 1024

    /** Scheme, host and port of an address, e.g. `http://192.168.1.5:8085`. */
    fun origin(address: String): String? {
        val (scheme, host, port) = ADDRESS.matchEntire(address)?.destructured ?: return null
        val http = scheme.lowercase()
        val name = if (host.startsWith("[")) host.lowercase() else asciiHost(host) ?: return null
        val number = port.toIntOrNull()
        if (number != null && number > 65535) return null
        val default = if (http == "https") 443 else 80
        return if (number == null || number == default) "$http://$name" else "$http://$name:$number"
    }

    private fun asciiHost(host: String): String? =
        try {
            IDN.toASCII(host).lowercase().ifEmpty { null }
        } catch (_: IllegalArgumentException) {
            null
        }

    /** The servers to try for what the user typed. Without a scheme: HTTPS first, then HTTP. */
    fun candidates(input: String): List<String>? {
        val address = input.trim()
        if (address.contains("://")) return origin(address)?.let { listOf(it) }
        return listOf(origin("https://$address") ?: return null, origin("http://$address") ?: return null)
    }

    /** Finds the Magpie server for what the user typed. Blocks: not for the main thread. */
    fun find(input: String, timeoutMs: Int = 8000): Result {
        var error = Error.UNREACHABLE
        for (candidate in candidates(input) ?: return Result.Failed(Error.INVALID)) {
            when (val result = check(candidate, timeoutMs)) {
                is Result.Found -> return result
                // Of several errors, keep the one that says most.
                is Result.Failed -> if (error == Error.UNREACHABLE || result.error == Error.CERTIFICATE) error = result.error
            }
        }
        return Result.Failed(error)
    }

    private fun check(candidate: String, timeoutMs: Int): Result =
        try {
            val (server, body) = get("$candidate/api/health", timeoutMs)
            val health = JSONObject(body)
            if (health.optString("app") == "magpie" && health.optBoolean("ok")) Result.Found(server) else Result.Failed(Error.NOT_MAGPIE)
        } catch (_: JSONException) {
            Result.Failed(Error.NOT_MAGPIE)
        } catch (_: SSLHandshakeException) {
            Result.Failed(Error.CERTIFICATE)
        } catch (_: SSLPeerUnverifiedException) {
            Result.Failed(Error.CERTIFICATE)
        } catch (_: IOException) {
            Result.Failed(Error.UNREACHABLE)
        }

    /** Server and body of the answer. Follows redirects itself: Java doesn't from HTTP to HTTPS. */
    private fun get(address: String, timeoutMs: Int): Pair<String, String> {
        var url = URL(address)
        repeat(10) {
            val connection = url.openConnection() as HttpURLConnection
            try {
                connection.connectTimeout = timeoutMs
                connection.readTimeout = timeoutMs
                connection.instanceFollowRedirects = false
                val status = connection.responseCode
                val location = connection.getHeaderField("Location")
                if (status !in 300..399 || location == null) {
                    val server = origin(url.toString()) ?: throw IOException("Redirected to $url")
                    val stream = if (status < 400) connection.inputStream else connection.errorStream
                    return server to (stream?.use(::readText) ?: "")
                }
                url = URL(url, location)
            } finally {
                connection.disconnect()
            }
        }
        throw IOException("Too many redirects")
    }

    /** Only the beginning: whatever answers at a mistyped address could send anything. */
    private fun readText(stream: InputStream): String {
        val buffer = ByteArray(MAX_BODY)
        var length = 0
        while (length < MAX_BODY) {
            val n = stream.read(buffer, length, MAX_BODY - length)
            if (n < 0) break
            length += n
        }
        return String(buffer, 0, length)
    }
}
