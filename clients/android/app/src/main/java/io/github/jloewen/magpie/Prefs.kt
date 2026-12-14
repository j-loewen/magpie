package io.github.jloewen.magpie

import android.content.Context
import android.content.SharedPreferences
import androidx.core.content.edit

/** What the app itself remembers. Everything else is on the server. */
class Prefs(context: Context) {
    private val prefs: SharedPreferences = context.getSharedPreferences("magpie", Context.MODE_PRIVATE)

    /** Address of the server without a path, e.g. `http://192.168.1.5:8085`. */
    var server: String?
        get() = prefs.getString("server", null)
        set(value) = prefs.edit { putString("server", value) }

    /** The web app's theme when it was last open, so the next start doesn't flash in other colours. */
    val theme: Theme?
        get() = if (prefs.contains("color")) Theme(prefs.getBoolean("dark", false), prefs.getInt("color", 0)) else null

    fun saveTheme(theme: Theme) =
        prefs.edit {
            putBoolean("dark", theme.dark)
            putInt("color", theme.color)
        }

    /** When the page sent the user to the system browser to sign in (ms); 0: it didn't. */
    var signInStarted: Long
        get() = prefs.getLong("signInStarted", 0)
        set(value) = prefs.edit { putLong("signInStarted", value) }

    /** Id of the share that the web app hasn't taken yet, see [Shares]. */
    var pendingShare: String?
        get() = prefs.getString("pendingShare", null)
        set(value) = prefs.edit { putString("pendingShare", value) }
}

/** [color]: around the page, behind the system bars. */
data class Theme(val dark: Boolean, val color: Int)
