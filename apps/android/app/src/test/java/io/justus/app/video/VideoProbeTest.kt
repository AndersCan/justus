package io.justus.app.video

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class VideoProbeTest {
    @Test
    fun takenAtParsesCompactUtcDate() {
        assertEquals("2026-12-22T10:11:12+00:00", VideoProbe.takenAtOf("20261222T101112.000Z"))
    }

    @Test
    fun takenAtRejectsYearsBefore1971() {
        assertNull(VideoProbe.takenAtOf("19700101T000000.000Z"))
        assertEquals("1971-01-01T00:00:00+00:00", VideoProbe.takenAtOf("19710101T000000.000Z"))
    }

    @Test
    fun takenAtRejectsMalformedAndInvalidDates() {
        assertNull(VideoProbe.takenAtOf(null))
        assertNull(VideoProbe.takenAtOf(""))
        assertNull(VideoProbe.takenAtOf("2026-12-22T10:11:12Z"))
        assertNull(VideoProbe.takenAtOf("20261322T101112.000Z"))
        assertNull(VideoProbe.takenAtOf("20261200T101112.000Z"))
        assertNull(VideoProbe.takenAtOf("20260230T101112.000Z"))
        assertNull(VideoProbe.takenAtOf("20261222T251112.000Z"))
    }

    @Test
    fun scaledSizeScalesLandscapeDownKeepingAspect() {
        assertEquals(1280 to 720, VideoProbe.scaledSize(1920, 1080, 720))
    }

    @Test
    fun scaledSizeKeepsPortraitOrientation() {
        assertEquals(720 to 1280, VideoProbe.scaledSize(1080, 1920, 720))
    }

    @Test
    fun scaledSizeNeverScalesUp() {
        assertEquals(640 to 480, VideoProbe.scaledSize(640, 480, 720))
    }

    @Test
    fun scaledSizeRoundsToEvenAndKeepsAtLeastTwo() {
        assertEquals(1000 to 500, VideoProbe.scaledSize(1001, 501, 720))
        assertEquals(2 to 2, VideoProbe.scaledSize(1, 1, 720))
    }

    @Test
    fun scaledSizeDownscalesWithIntegerMath() {
        // 1920 * 720 / 1080 is exactly 1280; floating point would give 1279.
        assertEquals(1280, VideoProbe.scaledSize(1920, 1080, 720).first)
        assertEquals(1920 to 1080, VideoProbe.scaledSize(1920, 1080, 1080))
    }

    @Test
    fun codecNameMapsKnownMimes() {
        assertEquals("h264", VideoProbe.codecName("video/avc"))
        assertEquals("h264", VideoProbe.codecName("VIDEO/AVC"))
        assertEquals("aac", VideoProbe.codecName("audio/mp4a-latm"))
    }

    @Test
    fun codecNameFallsBackToLowerCasedSubtype() {
        assertEquals("hevc", VideoProbe.codecName("video/hevc"))
        assertEquals("dolby-vision", VideoProbe.codecName("Video/Dolby-Vision"))
        assertEquals("opus", VideoProbe.codecName("audio/Opus"))
    }
}
