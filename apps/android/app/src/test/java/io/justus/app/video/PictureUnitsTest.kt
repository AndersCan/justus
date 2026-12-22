package io.justus.app.video

import java.nio.ByteBuffer
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertNull
import org.junit.Test

class PictureUnitsTest {
    private val sps = byteArrayOf(0x67, 1, 2)
    private val text = byteArrayOf(0x06, 5, 9) + "+59.9139 TestPhone-7".toByteArray()
    private val slice = byteArrayOf(0x65, 7, 0, 0, 3, 1, 8)

    private fun long(unit: ByteArray) = byteArrayOf(0, 0, 0, 1) + unit

    private fun short(unit: ByteArray) = byteArrayOf(0, 0, 1) + unit

    private fun only(frame: ByteArray): ByteArray? =
        PictureUnits.only(ByteBuffer.wrap(frame))?.let { out -> ByteArray(out.remaining()).also { out.get(it) } }

    @Test
    fun text_beside_the_picture_is_left_out() {
        assertArrayEquals(long(sps) + long(slice), only(long(sps) + long(text) + long(slice)))
        assertArrayEquals(long(slice), only(long(slice) + long(text)))
    }

    @Test
    fun short_start_codes_are_read() {
        assertArrayEquals(long(sps) + long(slice), only(short(sps) + short(text) + short(slice)))
    }

    @Test
    fun a_frame_with_only_a_picture_is_unchanged() {
        assertArrayEquals(long(sps) + long(slice), only(long(sps) + long(slice)))
    }

    @Test
    fun a_frame_without_start_codes_is_refused() {
        assertNull(only(byteArrayOf(0, 0, 0, 7) + slice))
        assertNull(only(ByteArray(0)))
    }
}
