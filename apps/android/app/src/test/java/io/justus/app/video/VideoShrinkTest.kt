package io.justus.app.video

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class VideoShrinkTest {
    private fun source(bytes: Long = 1_000_000L, durationMs: Long = 10_000L) = VideoSource(
        id = "id", name = "clip.mp4", takenAt = null, bytes = bytes, sha256 = null,
        durationMs = durationMs, width = 640, height = 360, rotation = 0, codec = "h264",
        fps = 30.0, bitrate = null, hdr = false, audioCodec = "aac", audioChannels = 1,
        keyframeGapMs = 1000L, hasTrimEdit = false,
        canEncode = CanEncode(short720 = true, short1080 = true),
    )

    @Test
    fun systemMayStopOnlyForCodecErrors() {
        for (code in listOf(3001, 3002, 4001, 4002, 5001, 7001)) assertTrue("$code", systemMayStop(code))
        for (code in listOf(2001, 3000, 4000, 6001)) assertFalse("$code", systemMayStop(code))
    }

    @Test
    fun errorForCodeMapsRanges() {
        assertEquals(VideoError.NO_SPACE, errorForCode(2001, hdr = false, noSpace = true))
        assertEquals(VideoError.UNREADABLE, errorForCode(2001, hdr = false, noSpace = false))
        assertEquals(VideoError.CANNOT_CONVERT_HDR, errorForCode(3001, hdr = true, noSpace = false))
        assertEquals(VideoError.CANNOT_CONVERT_HDR, errorForCode(5001, hdr = true, noSpace = false))
        assertEquals(VideoError.UNSUPPORTED_SOURCE, errorForCode(3001, hdr = false, noSpace = false))
        assertEquals(VideoError.CANNOT_ENCODE, errorForCode(4001, hdr = false, noSpace = false))
        assertEquals(VideoError.FAILED, errorForCode(7001, hdr = false, noSpace = false))
    }

    @Test
    fun outputEstimateRemuxIsSourceSize() {
        val request = ShrinkRequest(true, 0, 0, 0, 0, 0, 0f)
        assertEquals(1234L, outputEstimate(request, source(bytes = 1234L)))
    }

    @Test
    fun outputEstimateEncodeAddsTenPercentAndSlack() {
        // (1_000_000 + 128_000) bit/s * 10 s / 8 = 1_410_000 bytes; * 1.1 = 1_551_000; + 65_536.
        val request = ShrinkRequest(false, 640, 360, 1_000_000, 128_000, 30, 1f)
        assertEquals(1_616_536L, outputEstimate(request, source(durationMs = 10_000L)))
    }
}
