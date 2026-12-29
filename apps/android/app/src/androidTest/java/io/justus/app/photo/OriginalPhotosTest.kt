package io.justus.app.photo

import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class OriginalPhotosTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val dir = File(app.cacheDir, "originals-test")
    private val picked = File(app.cacheDir, "picked.bin")
    private val photos = OriginalPhotos(app.contentResolver, dir)

    @After
    fun cleanUp() {
        dir.deleteRecursively()
        picked.delete()
    }

    @Test
    fun aPickedPhotoKeepsEveryByteWithPlaceAndCamera() {
        PhotoFixtures.save(PhotoFixtures.halves(), picked)
        PhotoFixtures.addCameraDetails(picked)

        val item = photos.stage(Uri.fromFile(picked), "Beach.jpg")

        val kept = File(item.getString("path"))
        assertArrayEquals(picked.readBytes(), kept.readBytes())
        assertEquals("bin", kept.extension)
        assertEquals("Beach.jpg", item.getString("name"))
        assertEquals("2026-08-01T12:00:00", item.getString("takenAt"))
        assertTrue(item.getBoolean("untouched"))
        assertFalse(item.has("original"))
        val thumb = File(item.getString("thumb")).readBytes()
        assertArrayEquals(byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte()), thumb.copyOf(3))
    }

    @Test
    fun aPhotoThisPhoneCannotOpenIsKeptWithoutAThumbnail() {
        picked.writeText("a format from the future")

        val item = photos.stage(Uri.fromFile(picked), null)

        val kept = File(item.getString("path"))
        assertArrayEquals(picked.readBytes(), kept.readBytes())
        assertEquals("bin", kept.extension)
        assertFalse(item.has("thumb"))
        assertEquals(listOf(kept), dir.listFiles()!!.toList())
    }
}
