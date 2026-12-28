package io.justus.app.photo

import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.ImageDecoder
import android.media.ExifInterface
import android.os.Build
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class PhotoConvertTest {
    private val cache = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "convert-test")
    private val photo = File(cache, "photo.jpg")
    private val out = File(cache, "out.jpg")

    @Before
    fun start() {
        cleanUp()
        cache.mkdirs()
    }

    @After
    fun cleanUp() {
        cache.deleteRecursively()
    }

    private fun convert(hdr: Boolean) = PhotoConvert(cache).toJpeg(photo.path, out.path, hdr)

    private fun assertNothingLeft() {
        assertEquals(listOf(photo), cache.walk().filter { it.isFile }.toList())
    }

    private fun read(file: File): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, _, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
        }

    /** JPEG changes a colour a little, so only the strongest part is compared. */
    private fun strongest(colour: Int) =
        listOf("red" to Color.red(colour), "green" to Color.green(colour), "blue" to Color.blue(colour))
            .maxBy { it.second }.first

    @Test
    @SdkSuppress(minSdkVersion = 34)
    fun aTurnedPhotoKeepsItsLightAndComesOutUpright() {
        val light = PhotoFixtures.halves(Color.WHITE, Color.BLACK, PhotoFixtures.WIDTH / 4, PhotoFixtures.HEIGHT / 4)
        PhotoFixtures.save(PhotoFixtures.withLayer(light), photo)
        PhotoFixtures.addCameraDetails(photo)
        assertTrue("the picture made for this test has no layer", read(photo).hasGainmap())

        assertEquals(ConvertResult.MADE, convert(hdr = true))

        val made = read(out)
        assertEquals(PhotoFixtures.HEIGHT to PhotoFixtures.WIDTH, made.width to made.height)
        assertEquals("red", strongest(made.getPixel(made.width / 2, 20)))
        assertEquals("blue", strongest(made.getPixel(made.width / 2, made.height - 20)))

        val layer = made.gainmap!!
        assertEquals(4f, layer.displayRatioForFullHdr, 0.1f)
        assertEquals(4f, layer.ratioMax[0], 0.1f)
        val pixels = layer.gainmapContents
        assertTrue("the layer was not turned", pixels.height > pixels.width)
        val isGrey = pixels.config == Bitmap.Config.ALPHA_8
        val brightness = { y: Int ->
            val pixel = pixels.getPixel(pixels.width / 2, y)
            if (isGrey) Color.alpha(pixel) else Color.red(pixel)
        }
        assertTrue("the light is not where it was", brightness(5) > brightness(pixels.height - 5) + 100)

        val parts = JpegParts(out.readBytes())
        assertTrue(parts.hasGoogleLayer)
        assertEquals(Build.VERSION.SDK_INT >= 35, parts.hasIsoLayer)
    }

    @Test
    @SdkSuppress(minSdkVersion = 34)
    fun aTurnedPhotoNotAskedForInHdrComesOutUprightWithoutItsLayer() {
        PhotoFixtures.save(PhotoFixtures.withLayer(PhotoFixtures.halves()), photo)
        PhotoFixtures.addCameraDetails(photo)
        assertTrue("the picture made for this test has no layer", read(photo).hasGainmap())

        assertEquals(ConvertResult.MADE, convert(hdr = false))

        val made = read(out)
        assertFalse(made.hasGainmap())
        assertEquals(PhotoFixtures.HEIGHT to PhotoFixtures.WIDTH, made.width to made.height)
        assertEquals("red", strongest(made.getPixel(made.width / 2, 20)))
        assertEquals("blue", strongest(made.getPixel(made.width / 2, made.height - 20)))
    }

    @Test
    fun placeAndCameraAreGone() {
        PhotoFixtures.save(PhotoFixtures.halves(), photo)
        PhotoFixtures.addCameraDetails(photo)
        assertNotNull(ExifInterface(photo).getAttribute(ExifInterface.TAG_GPS_LATITUDE))

        assertEquals(ConvertResult.MADE, convert(hdr = false))

        val exif = ExifInterface(out)
        assertNull(exif.getAttribute(ExifInterface.TAG_GPS_LATITUDE))
        assertNull(exif.getAttribute(ExifInterface.TAG_MAKE))
        assertNull(exif.getAttribute(ExifInterface.TAG_DATETIME_ORIGINAL))
        val text = String(out.readBytes(), Charsets.ISO_8859_1)
        assertFalse(text.contains("Exif\u0000"))
    }

    @Test
    fun aPhotoWithoutALayerCannotBecomeHdr() {
        PhotoFixtures.save(PhotoFixtures.halves(), photo)
        assertEquals(ConvertResult.CANNOT, convert(hdr = true))
        assertNothingLeft()
    }

    @Test
    @SdkSuppress(minSdkVersion = 34)
    fun aLayerWithoutLightCannotBecomeHdr() {
        PhotoFixtures.save(PhotoFixtures.withLayer(PhotoFixtures.halves(Color.GRAY, Color.GRAY, 200, 100)), photo)
        assertTrue("the picture made for this test has no layer", read(photo).hasGainmap())
        assertEquals(ConvertResult.CANNOT, convert(hdr = true))
        assertNothingLeft()
    }

    @Test
    fun aFileThatIsNoPhotoLeavesNothing() {
        photo.writeText("not a photo")
        assertEquals(ConvertResult.CANNOT, convert(hdr = false))
        assertNothingLeft()
    }

    @Test
    fun aPhotoReadyTooLateIsNotLeftBehind() {
        PhotoFixtures.save(PhotoFixtures.halves(), photo)
        assertEquals(ConvertResult.LATER, PhotoConvert(cache).toJpeg(photo.path, out.path, hdr = false) { false })
        assertNothingLeft()
    }
}
