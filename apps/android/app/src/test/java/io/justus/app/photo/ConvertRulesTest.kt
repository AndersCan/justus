package io.justus.app.photo

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class ConvertRulesTest {
    @Test
    fun aFullPhoneOrTooLittleMemorySaysNothingAboutThePhoto() {
        val room = 1_000_000_000L
        assertEquals(ConvertResult.LATER, resultOf(OutOfMemoryError(), room))
        assertEquals(ConvertResult.LATER, resultOf(IllegalStateException("JPEG encode failed"), 0))
        assertEquals(ConvertResult.CANNOT, resultOf(IllegalStateException("not a photo"), room))
    }

    @Test
    fun onlyFilesInsideTheFolderAreTaken() {
        val root = Files.createTempDirectory("cache").toFile().canonicalFile
        val cache = File(root, "cache").apply { mkdirs() }
        val photo = File(cache, "made/1.jpg")
        assertEquals(photo, insideFolder(cache, photo.path))
        assertEquals(photo, insideFolder(cache, "$cache/other/../made/1.jpg"))

        Files.createSymbolicLink(File(cache, "link").toPath(), root.toPath())
        val outside = listOf("", "made/1.jpg", cache.path, "$cache/../albums/1.jpg", "$cache-2/1.jpg", "$cache/link/1.jpg")
        for (path in outside) assertNull(path, insideFolder(cache, path))
    }
}
