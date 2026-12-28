package io.justus.app.photo

import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ConvertRulesTest {
    private val ready = PhoneState(batterySaver = false, batteryPercent = 80, charging = false, inFront = true)

    @Test
    fun aPhoneInUseWithPowerConverts() {
        assertFalse(convertLater(ready))
        assertFalse(convertLater(ready.copy(batteryPercent = 20)))
        assertFalse(convertLater(ready.copy(batteryPercent = 5, charging = true)))
    }

    @Test
    fun savingPowerALowBatteryOrTheBackgroundMeanLater() {
        assertTrue(convertLater(ready.copy(batterySaver = true, charging = true)))
        assertTrue(convertLater(ready.copy(batteryPercent = 19)))
        assertTrue(convertLater(ready.copy(inFront = false)))
    }

    @Test
    fun aPhoneThatDoesNotTellItsBatteryConverts() {
        assertFalse(convertLater(ready.copy(batteryPercent = Int.MIN_VALUE)))
    }

    @Test
    fun aFullPhoneOrTooLittleMemorySaysNothingAboutThePhoto() {
        val room = 1_000_000_000L
        assertEquals(ConvertResult.LATER, resultOf(OutOfMemoryError(), room))
        assertEquals(ConvertResult.LATER, resultOf(IllegalStateException("JPEG encode failed"), 0))
        assertEquals(ConvertResult.CANNOT, resultOf(IllegalStateException("HDR layer missing"), room))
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

    @Test
    fun aFileNeedsEveryLayerItsAndroidVersionWrites() {
        assertTrue(hasNeededLayers(sdk = 34, google = true, iso = false))
        assertTrue(hasNeededLayers(sdk = 35, google = true, iso = true))
        assertFalse(hasNeededLayers(sdk = 35, google = true, iso = false))
        assertFalse(hasNeededLayers(sdk = 36, google = false, iso = true))
    }

    @Test
    fun aLayerIsFlatUntilPixelsDiffer() {
        val spread = Spread()
        spread.add(intArrayOf(0x40000000, 0x40000000))
        spread.add(intArrayOf(0x42000000))
        assertTrue(spread.isFlat)
        spread.add(intArrayOf(0x60000000))
        assertFalse(spread.isFlat)
    }
}
