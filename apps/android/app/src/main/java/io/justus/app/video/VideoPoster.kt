package io.justus.app.video

import android.graphics.Bitmap
import android.media.MediaMetadataRetriever
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import kotlin.math.roundToInt

/**
 * Writes the poster frame of a finished video. It reads the finished output file, not the
 * source, so the picture cannot disagree with the video that was actually delivered.
 */
object VideoPoster {
    internal const val MAX_EDGE = 640
    private const val JPEG_QUALITY = 78
    private const val NEAR_BLACK = 24
    private const val SAMPLE_SIZE = 16
    private const val STEP_MS = 100L
    private const val LAST_MS = 1000L

    /** Writes a JPEG of the poster frame to [dest]. A failed write leaves no file behind. */
    fun write(video: File, dest: File) {
        val retriever = MediaMetadataRetriever()
        val tmp = File(dest.parentFile, dest.name + ".tmp")
        try {
            retriever.setDataSource(video.path)
            val durationMs = retriever
                .extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
                ?.toLongOrNull() ?: 0L
            val frame = pickFrame(retriever, durationMs)
                ?: throw VideoFailure(VideoError.FAILED, "no poster frame")
            try {
                val scaled = scaleToEdge(frame)
                try {
                    save(scaled, tmp)
                    if (!tmp.renameTo(dest)) throw IOException("rename failed")
                } finally {
                    if (scaled !== frame) scaled.recycle()
                }
            } finally {
                frame.recycle()
            }
        } catch (e: IOException) {
            throw VideoFailure(VideoError.FAILED, cause = e)
        } catch (e: RuntimeException) {
            throw VideoFailure(VideoError.FAILED, cause = e)
        } finally {
            retriever.release()
            tmp.delete()
        }
    }

    internal fun save(picture: Bitmap, dest: File) {
        FileOutputStream(dest).use { out ->
            if (!picture.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)) {
                throw IOException("jpeg encode failed")
            }
        }
    }

    /**
     * Samples frames at 0, 100, ... 1000 ms, not past the duration. The first frame that is
     * not near black wins; otherwise the brightest one seen. Only the best frame so far is kept.
     */
    private fun pickFrame(retriever: MediaMetadataRetriever, durationMs: Long): Bitmap? {
        var best: Bitmap? = null
        var bestLuma = -1
        var ms = 0L
        while (ms <= LAST_MS) {
            if (ms > 0 && ms > durationMs) break
            val frame = retriever.getFrameAtTime(ms * 1000, MediaMetadataRetriever.OPTION_CLOSEST)
            if (frame != null) {
                val luma = lumaOf(frame)
                if (luma >= NEAR_BLACK) {
                    best?.recycle()
                    return frame
                }
                if (luma > bestLuma) {
                    best?.recycle()
                    best = frame
                    bestLuma = luma
                } else {
                    frame.recycle()
                }
            }
            ms += STEP_MS
        }
        return best
    }

    private fun lumaOf(frame: Bitmap): Int {
        val small = Bitmap.createScaledBitmap(frame, SAMPLE_SIZE, SAMPLE_SIZE, true)
        try {
            val pixels = IntArray(SAMPLE_SIZE * SAMPLE_SIZE)
            small.getPixels(pixels, 0, SAMPLE_SIZE, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE)
            return meanLuma(pixels)
        } finally {
            if (small !== frame) small.recycle()
        }
    }

    /** Scales so the long edge is at most [MAX_EDGE]. Never scales up. Returns [frame] itself when no scaling is needed. */
    private fun scaleToEdge(frame: Bitmap): Bitmap {
        val longEdge = maxOf(frame.width, frame.height)
        if (longEdge <= MAX_EDGE) return frame
        val scale = MAX_EDGE.toFloat() / longEdge
        val w = (frame.width * scale).roundToInt().coerceAtLeast(1)
        val h = (frame.height * scale).roundToInt().coerceAtLeast(1)
        return Bitmap.createScaledBitmap(frame, w, h, true)
    }
}

/** Mean Rec. 601 luma (0..255) of ARGB pixels. */
internal fun meanLuma(pixels: IntArray): Int {
    if (pixels.isEmpty()) return 0
    var sum = 0L
    for (p in pixels) {
        val r = (p shr 16) and 0xFF
        val g = (p shr 8) and 0xFF
        val b = p and 0xFF
        sum += (r * 299 + g * 587 + b * 114) / 1000
    }
    return (sum / pixels.size).toInt()
}
