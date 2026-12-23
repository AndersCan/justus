package io.justus.app.video

import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import java.io.File
import java.time.DateTimeException
import java.time.LocalDate
import java.time.LocalTime
import java.util.Locale
import kotlin.math.max
import kotlin.math.min
import org.json.JSONObject

data class CanEncode(val short720: Boolean, val short1080: Boolean)

data class VideoSource(
    val id: String,
    val name: String,
    val takenAt: String?,
    val bytes: Long,
    val sha256: String?,
    val durationMs: Long,
    val width: Int,
    val height: Int,
    val rotation: Int,
    val codec: String,
    val fps: Double?,
    val bitrate: Long?,
    val hdr: Boolean,
    val audioCodec: String?,
    val audioChannels: Int?,
    val keyframeGapMs: Long?,
    val hasTrimEdit: Boolean?,
    val canEncode: CanEncode,
    /** Dolby Vision with no ordinary HDR picture under it. Not sent to the page. */
    val dolbyOnly: Boolean = false,
) {
    fun toJson(): JSONObject {
        val o = JSONObject()
        o.put("id", id)
        o.put("name", name)
        takenAt?.let { o.put("takenAt", it) }
        o.put("bytes", bytes)
        sha256?.let { o.put("sha256", it) }
        o.put("durationMs", durationMs)
        o.put("width", width)
        o.put("height", height)
        o.put("rotation", rotation)
        o.put("codec", codec)
        fps?.let { o.put("fps", it) }
        bitrate?.let { o.put("bitrate", it) }
        o.put("hdr", hdr)
        audioCodec?.let { o.put("audioCodec", it) }
        audioChannels?.let { o.put("audioChannels", it) }
        keyframeGapMs?.let { o.put("keyframeGapMs", it) }
        hasTrimEdit?.let { o.put("hasTrimEdit", it) }
        o.put(
            "canEncode",
            JSONObject()
                .put("short720", canEncode.short720)
                .put("short1080", canEncode.short1080),
        )
        return o
    }
}

object VideoProbe {
    private const val AVC = "video/avc"
    private const val DOLBY_VISION = "video/dolby-vision"
    private const val MAX_HOPS = 700

    private val TAKEN = Regex("""(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(?:\.\d+)?Z""")

    fun read(file: File, id: String, name: String, sha256: String?): VideoSource {
        val extractor = MediaExtractor()
        val retriever = MediaMetadataRetriever()
        try {
            return probe(file, id, name, sha256, extractor, retriever)
        } catch (e: VideoFailure) {
            throw e
        } catch (e: Exception) {
            throw VideoFailure(VideoError.UNREADABLE, cause = e)
        } finally {
            extractor.release()
            retriever.release()
        }
    }

    private fun probe(
        file: File,
        id: String,
        name: String,
        sha256: String?,
        extractor: MediaExtractor,
        retriever: MediaMetadataRetriever,
    ): VideoSource {
        if (Mp4Facts.isCutOff(file)) unreadable()
        extractor.setDataSource(file.absolutePath)
        if (extractor.drmInitData != null) throw VideoFailure(VideoError.COPY_PROTECTED)
        retriever.setDataSource(file.absolutePath)

        var videoIdx = -1
        var audioIdx = -1
        for (i in 0 until extractor.trackCount) {
            val mime = extractor.getTrackFormat(i).getString(MediaFormat.KEY_MIME).orEmpty()
            if (videoIdx < 0 && mime.startsWith("video/")) videoIdx = i
            if (audioIdx < 0 && mime.startsWith("audio/")) audioIdx = i
        }
        if (videoIdx < 0) unreadable()

        val vf = extractor.getTrackFormat(videoIdx)
        val vmime = vf.getString(MediaFormat.KEY_MIME).orEmpty()

        val codedW = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH)
            ?.toIntOrNull()?.takeIf { it > 0 } ?: unreadable()
        val codedH = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT)
            ?.toIntOrNull()?.takeIf { it > 0 } ?: unreadable()
        val durationMs = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
            ?.toLongOrNull()?.takeIf { it > 0 } ?: unreadable()
        val rotation = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION)
            ?.toIntOrNull() ?: 0
        val swap = rotation == 90 || rotation == 270
        val width = if (swap) codedH else codedW
        val height = if (swap) codedW else codedH

        val frames = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)
            ?.toLongOrNull()
        val fps = frames?.let { it * 1000.0 / durationMs }
        val bitrate = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE)
            ?.toLongOrNull()
        val takenAt = takenAtOf(retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DATE))

        val transfer = if (vf.containsKey(MediaFormat.KEY_COLOR_TRANSFER)) {
            vf.getInteger(MediaFormat.KEY_COLOR_TRANSFER)
        } else {
            -1
        }
        val hdr = transfer == MediaFormat.COLOR_TRANSFER_ST2084 ||
            transfer == MediaFormat.COLOR_TRANSFER_HLG ||
            vmime == DOLBY_VISION

        var audioCodec: String? = null
        var audioChannels: Int? = null
        if (audioIdx >= 0) {
            val af = extractor.getTrackFormat(audioIdx)
            audioCodec = codecName(af.getString(MediaFormat.KEY_MIME).orEmpty())
            if (af.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                audioChannels = af.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
            }
        }

        val encoders = avcEncoderCaps()
        val canEncode = CanEncode(
            short720 = fits(encoders, width, height, 720),
            short1080 = fits(encoders, width, height, 1080),
        )

        return VideoSource(
            id = id,
            name = name,
            takenAt = takenAt,
            bytes = file.length(),
            sha256 = sha256,
            durationMs = durationMs,
            width = width,
            height = height,
            rotation = rotation,
            codec = codecName(vmime),
            fps = fps,
            bitrate = bitrate,
            hdr = hdr,
            audioCodec = audioCodec,
            audioChannels = audioChannels,
            keyframeGapMs = keyframeGapMs(extractor, videoIdx, durationMs),
            hasTrimEdit = Mp4Facts.hasTrimEdit(file),
            canEncode = canEncode,
            dolbyOnly = vf.containsKey(MediaFormat.KEY_PROFILE) &&
                isDolbyOnly(vmime, vf.getInteger(MediaFormat.KEY_PROFILE)),
        )
    }

    private fun unreadable(): Nothing = throw VideoFailure(VideoError.UNREADABLE)

    private fun avcEncoderCaps(): List<MediaCodecInfo.VideoCapabilities> =
        MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
            .filter { it.isEncoder }
            .mapNotNull { info ->
                info.supportedTypes.firstOrNull { it.equals(AVC, ignoreCase = true) }
                    ?.let { info.getCapabilitiesForType(it).videoCapabilities }
            }

    private fun fits(
        encoders: List<MediaCodecInfo.VideoCapabilities>,
        width: Int,
        height: Int,
        shortSide: Int,
    ): Boolean {
        val (w, h) = scaledSize(width, height, shortSide)
        return encoders.any { it.isSizeSupported(w, h) || it.isSizeSupported(h, w) }
    }

    /** Largest key-frame distance in ms, including the tail to the end; null if not finished. */
    private fun keyframeGapMs(extractor: MediaExtractor, track: Int, durationMs: Long): Long? {
        extractor.selectTrack(track)
        extractor.seekTo(0, MediaExtractor.SEEK_TO_CLOSEST_SYNC)
        var cur = extractor.sampleTime
        if (cur < 0) return null
        var maxGapUs = 0L
        var hops = 0
        while (true) {
            if (hops++ >= MAX_HOPS) return null
            extractor.seekTo(cur + 1, MediaExtractor.SEEK_TO_NEXT_SYNC)
            val next = extractor.sampleTime
            if (next < 0) {
                val tailUs = max(0L, durationMs * 1000 - cur)
                return max(maxGapUs, tailUs) / 1000
            }
            if (next <= cur) return null
            maxGapUs = max(maxGapUs, next - cur)
            cur = next
        }
    }

    internal fun takenAtOf(raw: String?): String? {
        val s = raw?.trim() ?: return null
        val m = TAKEN.matchEntire(s) ?: return null
        val v = m.groupValues.drop(1).map { it.toInt() }
        if (v[0] < 1971) return null
        return try {
            LocalDate.of(v[0], v[1], v[2])
            LocalTime.of(v[3], v[4], v[5])
            String.format(
                Locale.ROOT,
                "%04d-%02d-%02dT%02d:%02d:%02d+00:00",
                v[0], v[1], v[2], v[3], v[4], v[5],
            )
        } catch (e: DateTimeException) {
            null
        }
    }

    /** Profile 5: its colours mean nothing to a decoder or a converter that expects HLG or PQ. */
    internal fun isDolbyOnly(mime: String, profile: Int): Boolean =
        mime == DOLBY_VISION && profile == MediaCodecInfo.CodecProfileLevel.DolbyVisionProfileDvheStn

    internal fun scaledSize(width: Int, height: Int, shortSide: Int): Pair<Int, Int> {
        val short = min(width, height)
        return even(scaleDim(width, shortSide, short)) to even(scaleDim(height, shortSide, short))
    }

    private fun scaleDim(v: Int, shortSide: Int, short: Int): Int =
        if (short > shortSide) (v.toLong() * shortSide / short).toInt() else v

    private fun even(v: Int): Int = max(2, v - v % 2)

    internal fun codecName(mime: String): String {
        val m = mime.lowercase()
        return when (m) {
            AVC -> "h264"
            "audio/mp4a-latm" -> "aac"
            else -> m.substringAfter('/')
        }
    }
}
