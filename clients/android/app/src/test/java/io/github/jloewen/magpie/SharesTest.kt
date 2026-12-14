package io.github.jloewen.magpie

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SharesTest {
    private fun isForeign(scheme: String?, authority: String?) = Shares.isForeign(scheme, authority, "io.github.jloewen.magpie")

    @Test
    fun takesOnlyFilesOfOtherApps() {
        assertTrue(isForeign("content", "media"))
        assertTrue(isForeign("content", "com.android.chrome.FileProvider"))
        assertTrue(isForeign("content", "10@com.example.files"))
        // Another app that tries to get at Magpie's own files.
        assertFalse(isForeign("file", ""))
        assertFalse(isForeign("content", "io.github.jloewen.magpie.files"))
        assertFalse(isForeign("content", "0@io.github.jloewen.magpie.files"))
        assertFalse(isForeign("content", "io.github.jloewen.magpie"))
        assertFalse(isForeign("content", null))
        assertFalse(isForeign(null, null))
    }
}
