package io.github.jloewen.magpie

import android.annotation.SuppressLint
import android.graphics.Color
import android.view.View
import android.webkit.WebView
import android.widget.FrameLayout
import androidx.activity.ComponentActivity
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat

/** A WebView with what both pages (connect page and web app) need. */
@SuppressLint("SetJavaScriptEnabled")
fun ComponentActivity.createWebView() =
    WebView(this).apply {
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        setBackgroundColor(Color.TRANSPARENT)
    }

/** Shows the view between the system bars and above the keyboard. Returns the frame around it. */
fun ComponentActivity.showBetweenBars(view: View): FrameLayout {
    enableEdgeToEdge()
    val frame = FrameLayout(this)
    frame.addView(view, FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT))
    ViewCompat.setOnApplyWindowInsetsListener(frame) { v, insets ->
        val space = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout() or WindowInsetsCompat.Type.ime())
        v.setPadding(space.left, space.top, space.right, space.bottom)
        // Used up here, or the page would add its own space for them again.
        WindowInsetsCompat.CONSUMED
    }
    setContentView(frame)
    return frame
}

/** Dark or light icons in the system bars. */
fun ComponentActivity.setBarIcons(darkBackground: Boolean) {
    WindowCompat.getInsetsController(window, window.decorView).apply {
        isAppearanceLightStatusBars = !darkBackground
        isAppearanceLightNavigationBars = !darkBackground
    }
}
