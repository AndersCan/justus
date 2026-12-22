package io.justus.app.video

import androidx.media3.transformer.ExportResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class OutputCheckTest {
    private val avc = OutputTrack("video/avc", null)
    private val aac = OutputTrack("audio/mp4a-latm", null)
    private val transmuxed = ExportResult.CONVERSION_PROCESS_TRANSMUXED
    private val transcoded = ExportResult.CONVERSION_PROCESS_TRANSCODED
    private val notApplicable = ExportResult.CONVERSION_PROCESS_NA

    private fun check(
        remux: Boolean = false,
        videoProcess: Int = transmuxed,
        audioProcess: Int = transmuxed,
        sourceHasAudio: Boolean = true,
        tracks: List<OutputTrack> = listOf(avc, aac),
    ): VideoError? = decide(remux, videoProcess, audioProcess, sourceHasAudio, tracks)

    @Test
    fun cleanTranscodeIsAccepted() {
        assertNull(check(videoProcess = transcoded, audioProcess = transcoded))
    }

    @Test
    fun remuxWithTransmuxedTracksIsAccepted() {
        assertNull(check(remux = true))
    }

    @Test
    fun remuxWithNotApplicableAudioIsAccepted() {
        assertNull(check(remux = true, audioProcess = notApplicable, sourceHasAudio = false, tracks = listOf(avc)))
    }

    @Test
    fun remuxWithTranscodedVideoIsUnsupported() {
        assertEquals(VideoError.UNSUPPORTED_SOURCE, check(remux = true, videoProcess = transcoded))
    }

    @Test
    fun remuxWithTranscodedAudioIsUnsupported() {
        assertEquals(VideoError.UNSUPPORTED_SOURCE, check(remux = true, audioProcess = transcoded))
    }

    @Test
    fun noVideoTrackFails() {
        assertEquals(VideoError.FAILED, check(tracks = listOf(aac)))
    }

    @Test
    fun twoVideoTracksFail() {
        assertEquals(VideoError.FAILED, check(tracks = listOf(avc, avc, aac)))
    }

    @Test
    fun nonAvcVideoCannotEncode() {
        assertEquals(VideoError.CANNOT_ENCODE, check(tracks = listOf(OutputTrack("video/hevc", null), aac)))
    }

    @Test
    fun twoAudioTracksFail() {
        assertEquals(VideoError.FAILED, check(tracks = listOf(avc, aac, aac)))
    }

    @Test
    fun dataTrackFails() {
        assertEquals(VideoError.FAILED, check(tracks = listOf(avc, aac, OutputTrack("application/x-data", null))))
    }

    @Test
    fun sourceAudioWithoutOutputAudioLosesSound() {
        assertEquals(VideoError.SOUND_WOULD_BE_LOST, check(tracks = listOf(avc)))
    }

    @Test
    fun noSourceAudioAndNoOutputAudioIsAccepted() {
        assertNull(check(sourceHasAudio = false, tracks = listOf(avc)))
    }

    @Test
    fun nonAacAudioCannotEncode() {
        assertEquals(
            VideoError.CANNOT_ENCODE,
            check(tracks = listOf(avc, OutputTrack("audio/opus", null))),
        )
    }

    @Test
    fun nonAacAudioInRemuxIsUnsupported() {
        assertEquals(
            VideoError.UNSUPPORTED_SOURCE,
            check(remux = true, tracks = listOf(avc, OutputTrack("audio/opus", null))),
        )
    }
}
