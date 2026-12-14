package io.github.jloewen.magpie

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DownloadsTest {
    @Test
    fun onlyTheApi() {
        assertTrue(Downloads.isAllowed("/api/export?folderId=1"))
        for (path in listOf("https://example.com/api/x", "//example.com/api/x", "@example.com/api/", "/settings", "/api/../x", ".example.com/api/")) {
            assertFalse(path, Downloads.isAllowed(path))
        }
    }

    @Test
    fun namesOfFiles() {
        assertEquals("Trip plan.pdf", Downloads.fileName("""attachment; filename="Trip plan.pdf"""", "x"))
        assertEquals("Käse + Brot.pdf", Downloads.fileName("""attachment; filename="K_se.pdf"; filename*=UTF-8''K%C3%A4se%20+%20Brot.pdf""", "x"))
        assertEquals("magpie-export.zip", Downloads.fileName(null, "magpie-export.zip"))
        assertEquals("_etc_passwd", Downloads.fileName("""attachment; filename="../etc/passwd"""", "x"))
        assertEquals("file", Downloads.safeName("..", "file"))
    }
}
