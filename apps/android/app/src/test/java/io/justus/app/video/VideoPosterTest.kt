package io.justus.app.video

import org.junit.Assert.assertEquals
import org.junit.Test

class VideoPosterTest {
    @Test
    fun emptyIsZero() {
        assertEquals(0, meanLuma(IntArray(0)))
    }

    @Test
    fun blackIsZero() {
        assertEquals(0, meanLuma(intArrayOf(0xFF000000.toInt(), 0xFF000000.toInt())))
    }

    @Test
    fun whiteIs255() {
        assertEquals(255, meanLuma(intArrayOf(0xFFFFFFFF.toInt(), 0xFFFFFFFF.toInt())))
    }

    @Test
    fun pureGreenUsesRec601Weight() {
        // 587 * 255 / 1000 = 149.685, truncated per pixel
        assertEquals(149, meanLuma(intArrayOf(0xFF00FF00.toInt())))
    }

    @Test
    fun meanOfBlackAndWhiteIsHalf() {
        // (0 + 255) / 2 = 127 with integer division
        assertEquals(127, meanLuma(intArrayOf(0xFF000000.toInt(), 0xFFFFFFFF.toInt())))
    }
}
