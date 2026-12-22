package io.justus.app.video

import android.media.MediaExtractor
import android.media.MediaFormat
import androidx.annotation.OptIn
import androidx.media3.common.util.UnstableApi
import androidx.media3.transformer.ExportResult
import java.io.File
import java.io.IOException

/** One track of a finished output file, as MediaExtractor reports it. */
internal data class OutputTrack(val mime: String, val durationMs: Long = 0)

/**
 * Checks a finished export against what was asked for and what the source had.
 * Any mismatch throws [VideoFailure] so the output is never delivered.
 */
object OutputCheck {
    @OptIn(UnstableApi::class)
    fun verify(output: File, staged: File, source: VideoSource, request: ShrinkRequest, export: ExportResult) {
        val tracks = readTracks(output)
        val error = decide(
            remux = request.remux,
            videoProcess = export.videoConversionProcess,
            audioProcess = export.audioConversionProcess,
            sourceHasAudio = source.audioCodec != null,
            tracks = tracks,
        )
        if (error != null) throw VideoFailure(error)
        // The length of a trimmed file may count the hidden part.
        val outputMs = tracks.maxOf { it.durationMs }
        val promisedMs = source.durationMs - Mp4Facts.lastFrameMs(staged)
        if (source.hasTrimEdit != true && isShorter(outputMs, promisedMs)) {
            throw VideoFailure(VideoError.UNREADABLE)
        }
    }

    private fun readTracks(output: File): List<OutputTrack> {
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(output.path)
            return List(extractor.trackCount) { i ->
                val format = extractor.getTrackFormat(i)
                val hasLength = format.containsKey(MediaFormat.KEY_DURATION)
                val durationUs = if (hasLength) format.getLong(MediaFormat.KEY_DURATION) else 0
                OutputTrack(format.getString(MediaFormat.KEY_MIME).orEmpty(), durationUs / 1000)
            }
        } catch (e: IOException) {
            throw VideoFailure(VideoError.FAILED, cause = e)
        } finally {
            extractor.release()
        }
    }
}

private const val MIN_SHORTFALL_MS = 500L

/** Whether footage was lost on the way. The same rule as `isShorter` in `@justus/core`. */
internal fun isShorter(outputMs: Long, sourceMs: Long): Boolean =
    sourceMs - outputMs > maxOf(MIN_SHORTFALL_MS, sourceMs / 50)

/** Pure decision over the output's tracks. Returns the error to throw, or null when the output is fine. */
@OptIn(UnstableApi::class)
internal fun decide(
    remux: Boolean,
    videoProcess: Int,
    audioProcess: Int,
    sourceHasAudio: Boolean,
    tracks: List<OutputTrack>,
): VideoError? {
    if (remux) {
        val audioOk = audioProcess == ExportResult.CONVERSION_PROCESS_TRANSMUXED ||
            audioProcess == ExportResult.CONVERSION_PROCESS_NA
        if (videoProcess != ExportResult.CONVERSION_PROCESS_TRANSMUXED || !audioOk) {
            return VideoError.UNSUPPORTED_SOURCE
        }
    }
    val video = tracks.filter { it.mime.startsWith("video/") }
    val audio = tracks.filter { it.mime.startsWith("audio/") }
    if (video.size != 1) return VideoError.FAILED
    if (video[0].mime != "video/avc") return VideoError.CANNOT_ENCODE
    if (audio.size > 1 || audio.size + video.size != tracks.size) return VideoError.FAILED
    if (sourceHasAudio && audio.isEmpty()) return VideoError.SOUND_WOULD_BE_LOST
    val first = audio.firstOrNull() ?: return null
    if (first.mime != "audio/mp4a-latm") {
        return if (remux) VideoError.UNSUPPORTED_SOURCE else VideoError.CANNOT_ENCODE
    }
    return null
}
