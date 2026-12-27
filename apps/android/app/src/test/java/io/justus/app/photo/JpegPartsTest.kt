package io.justus.app.photo

import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class JpegPartsTest {
    private val exif = segment(0xe1, "Exif\u0000\u0000MM and a version")
    private val googleLayer = segment(0xe1, "http://ns.adobe.com/xap/1.0/\u0000xmlns:hdrgm=\"http://ns.adobe.com/hdr-gain-map/1.0/\"")
    private val isoLayer = segment(0xe2, "urn:iso:std:iso:ts:21496:-1\u0000numbers")

    private fun segment(marker: Int, body: String): ByteArray {
        val length = body.length + 2
        return byteArrayOf(0xff.toByte(), marker.toByte(), (length shr 8).toByte(), length.toByte()) +
            body.toByteArray(Charsets.ISO_8859_1)
    }

    /** [pixels] stand in for the compressed picture. */
    private fun picture(pixels: String, vararg segments: ByteArray): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(0xff.toByte(), 0xd8.toByte()))
        segments.forEach(out::write)
        out.write(segment(0xda, "scan"))
        out.write(pixels.toByteArray())
        out.write(byteArrayOf(0xff.toByte(), 0xd9.toByte()))
        return out.toByteArray()
    }

    private fun table(photoBytes: Int, layerBytes: Int, layerOffset: Int): ByteArray {
        val body = ByteBuffer.allocate(4 + 8 + 2 + 12 + 4 + 32)
        body.put("MPF\u0000MM\u0000*".toByteArray()).putInt(8)
        body.putShort(1).putShort(0xb002.toShort()).putShort(7).putInt(32).putInt(26).putInt(0)
        body.putInt(0x030000).putInt(photoBytes).putInt(0).putInt(0)
        body.putInt(0).putInt(layerBytes).putInt(layerOffset).putInt(0)
        return segment(0xe2, String(body.array(), Charsets.ISO_8859_1))
    }

    /** The order in which Android 15 and later write a photo with its layer. */
    private fun photoWithLayer(vararg before: ByteArray, layer: ByteArray): ByteArray {
        val length = segment(0xe1, "http://ns.adobe.com/xap/1.0/\u0000<Item Item:Length=\"${layer.size}\"/>")
        fun photo(table: ByteArray) = picture("photo", *before, table, length)
        val photoBytes = photo(table(0, 0, 0)).size
        val origin = 2 + before.sumOf { it.size } + 4 + 4
        return photo(table(photoBytes, layer.size, photoBytes - origin)) + layer
    }

    private fun withoutExif(photo: ByteArray): ByteArray =
        ByteArrayOutputStream().also(JpegParts(photo)::writeWithoutExif).toByteArray()

    @Test
    fun tellsWhichLayersAFileHas() {
        val both = JpegParts(photoWithLayer(layer = picture("layer", googleLayer, isoLayer)))
        assertTrue(both.hasGoogleLayer && both.hasIsoLayer)
        val google = JpegParts(photoWithLayer(layer = picture("layer", googleLayer)))
        assertTrue(google.hasGoogleLayer && !google.hasIsoLayer)
        // Marks on the photo itself, with no second picture, are no layer.
        val none = JpegParts(picture("photo", googleLayer, isoLayer))
        assertFalse(none.hasGoogleLayer || none.hasIsoLayer)
    }

    @Test
    fun takesTheExifOutOfBothPicturesAndKeepsTheRestInStep() {
        val written = photoWithLayer(exif, layer = picture("layer".repeat(12), exif, googleLayer, isoLayer))
        val clean = withoutExif(written)
        assertArrayEquals(photoWithLayer(layer = picture("layer".repeat(12), googleLayer, isoLayer)), clean)
        assertTrue(JpegParts(clean).hasGoogleLayer && JpegParts(clean).hasIsoLayer)
    }

    @Test
    fun aShorterLengthMovesNothingBehindIt() {
        val small = picture("x".repeat(100 - picture("", exif).size), exif)
        val clean = withoutExif(photoWithLayer(layer = small))
        val text = String(clean, Charsets.ISO_8859_1)
        assertEquals(100, small.size)
        assertTrue(text.contains("Item:Length=\"${100 - exif.size}\" />"))
        assertFalse(JpegParts(clean).hasExif)
        assertArrayEquals(clean, withoutExif(clean))
    }

    @Test
    fun exifBehindTheTableMovesTheLayerCloser() {
        val layer = picture("layer", isoLayer)
        val before = photoWithLayer(layer = layer)
        val at = String(before, Charsets.ISO_8859_1).indexOf("ÿá")
        val moved = before.copyOfRange(0, at) + exif + before.copyOfRange(at, before.size)
        val sizes = String(moved, Charsets.ISO_8859_1).indexOf("MPF\u0000") + 4 + 26
        val numbers = ByteBuffer.wrap(moved)
        numbers.putInt(sizes + 4, numbers.getInt(sizes + 4) + exif.size)
        numbers.putInt(sizes + 24, numbers.getInt(sizes + 24) + exif.size)
        assertTrue(JpegParts(moved).hasIsoLayer)
        assertArrayEquals(before, withoutExif(moved))
    }

    @Test
    fun aPlainPhotoLosesOnlyItsExif() {
        val icc = segment(0xe2, "ICC_PROFILE\u0000")
        assertArrayEquals(picture("photo", icc), withoutExif(picture("photo", exif, icc)))
    }

    @Test
    fun aBrokenFileIsRefused() {
        val whole = picture("photo", exif)
        for (broken in listOf(ByteArray(0), "text".toByteArray(), whole.copyOf(12))) {
            assertThrows(IllegalArgumentException::class.java) { JpegParts(broken) }
        }
    }
}
