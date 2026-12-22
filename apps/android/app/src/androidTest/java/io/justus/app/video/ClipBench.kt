package io.justus.app.video

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Color
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

/**
 * Helpers for the on-device video tests. One instance per test.
 * Staging lives in filesDir/video-test (cleared by [clean]); kept outputs go to filesDir/video-outputs.
 */
class ClipBench {
    private val instr = InstrumentationRegistry.getInstrumentation()
    private val target = instr.targetContext
    private val stagingRoot = File(target.filesDir, "video-test")
    private val outputsDir = File(target.filesDir, "video-outputs")
    private val files = VideoFiles(stagingRoot)
    private var shrinker: VideoShrink? = null
    private val progress: MutableList<Int> = Collections.synchronizedList(mutableListOf())

    /** Progress values reported by the last [shrink] call, in order. */
    val lastProgress: List<Int> get() = synchronized(progress) { progress.toList() }

    fun clean() {
        stagingRoot.deleteRecursively()
    }

    /** Copies asset video/[clip] through VideoFiles.copyIn into a fresh staged directory. */
    fun stage(clip: String): Staged {
        val staged = files.create()
        instr.context.assets.open("video/$clip").use { input ->
            files.copyIn(input, staged.source) { false }
        }
        return staged
    }

    fun probe(staged: Staged, name: String, sha256: String? = null): VideoSource =
        VideoProbe.read(staged.source, staged.id, name, sha256)

    /** Default encode request: short side 720 (or less when the source is smaller), 2.5 Mbit video, 128 kbit audio, 30 fps, 2 s keyframes. */
    fun request(
        source: VideoSource,
        audioBitrate: Int = 96_000,
        fps: Int = 30,
        keyframeSeconds: Float = 2f,
        shortSide: Int = 720,
    ): ShrinkRequest {
        val w = source.width
        val h = source.height
        val short = min(shortSide, min(w, h))
        val long = (short.toDouble() * max(w, h) / min(w, h) / 2).roundToInt() * 2
        val (outW, outH) = if (w >= h) long to short else short to long
        // The app's own rule: the full rate at 1280x720, a proportional share below.
        val videoBitrate = (2_500_000L * outW * outH / (1280 * 720)).toInt()
        return ShrinkRequest(false, outW, outH, videoBitrate, audioBitrate, fps, keyframeSeconds)
    }

    fun remuxRequest(): ShrinkRequest = ShrinkRequest(true, 0, 0, 0, 0, 0, 0f)

    /** Runs VideoShrink on the main thread and waits up to 240 s for the outcome. */
    fun shrink(staged: Staged, source: VideoSource, request: ShrinkRequest): ShrinkOutcome {
        progress.clear()
        val latch = CountDownLatch(1)
        var outcome: ShrinkOutcome? = null
        instr.runOnMainSync {
            val s = VideoShrink(target)
            shrinker = s
            s.start(
                staged,
                source,
                request,
                { progress.add(it) },
                { outcome = it; latch.countDown() },
            )
        }
        check(latch.await(240, TimeUnit.SECONDS)) { "shrink of ${staged.id} timed out" }
        instr.runOnMainSync {
            shrinker?.close()
            shrinker = null
        }
        return checkNotNull(outcome)
    }

    /** Copies the output video and poster to filesDir/video-outputs/<name>.mp4 and .jpg. */
    fun keep(outcome: ShrinkOutcome, name: String): Pair<File, File> {
        val done = (outcome as? ShrinkOutcome.Done)?.result ?: error("keep $name: $outcome")
        outputsDir.mkdirs()
        val video = File(outputsDir, "$name.mp4")
        val poster = File(outputsDir, "$name.jpg")
        File(done.path).copyTo(video, overwrite = true)
        File(done.posterPath).copyTo(poster, overwrite = true)
        return video to poster
    }

    /** Fails when a top-level `free` box over 1000 bytes is left in [file]. */
    fun assertNoBigFree(file: File) {
        RandomAccessFile(file, "r").use { raf ->
            var at = 0L
            val head = ByteArray(16)
            while (at + 8 <= raf.length()) {
                raf.seek(at)
                raf.readFully(head, 0, 8)
                val size32 = ByteBuffer.wrap(head, 0, 8).int.toLong() and 0xFFFFFFFFL
                val type = String(head, 4, 4, Charsets.ISO_8859_1)
                val size = when (size32) {
                    0L -> raf.length() - at
                    1L -> { raf.readFully(head, 8, 8); ByteBuffer.wrap(head, 8, 8).long }
                    else -> size32
                }
                if (type == "free" && size > 1000) throw AssertionError("free box of $size bytes at $at in ${file.name}")
                if (size < 8) break
                at += size
            }
        }
    }

    fun log(line: String) {
        Log.i(TAG, line)
    }

    fun log(name: String, inBytes: Long, outcome: ShrinkOutcome) {
        when (outcome) {
            is ShrinkOutcome.Done -> {
                val r = outcome.result
                log("VIDEO $name in=$inBytes out=${r.bytes} ms=${r.elapsedMs} encoder=${r.encoder}")
            }
            is ShrinkOutcome.Failed ->
                log("VIDEO $name in=$inBytes FAILED ${outcome.error.code} ${outcome.detail.orEmpty()}")
        }
    }

    /** The frame at [us] microseconds, upright (display matrix applied). Caller recycles. */
    fun frameAt(file: File, us: Long): Bitmap {
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(file.absolutePath)
            return checkNotNull(r.getFrameAtTime(us, MediaMetadataRetriever.OPTION_CLOSEST)) {
                "no frame at $us us in ${file.name}"
            }
        } finally {
            r.release()
        }
    }

    /** Four characters for quarters TL, TR, BL, BR: R, G, B, W, or ? when no reference colour is near. */
    fun quarterColours(bitmap: Bitmap): String = buildString {
        for (qy in 0..1) for (qx in 0..1) {
            val x0 = 0.5 * qx + 0.125
            val y0 = 0.5 * qy + 0.125
            append(nearest(sample(bitmap, x0, y0, x0 + 0.25, y0 + 0.25)))
        }
    }

    /** Colour of the whole frame as one of R, G, B, W or ?. */
    fun dominant(bitmap: Bitmap): Char = nearest(sample(bitmap, 0.0, 0.0, 1.0, 1.0))

    /** Mime types of every track, in container order. */
    fun trackMimes(file: File): List<String> = trackFormats(file).map { it.getString(MediaFormat.KEY_MIME).orEmpty() }

    fun videoFormat(file: File): MediaFormat? =
        trackFormats(file).firstOrNull { it.getString(MediaFormat.KEY_MIME).orEmpty().startsWith("video/") }

    fun audioChannels(file: File): Int? =
        trackFormats(file)
            .firstOrNull { it.getString(MediaFormat.KEY_MIME).orEmpty().startsWith("audio/") }
            ?.takeIf { it.containsKey(MediaFormat.KEY_CHANNEL_COUNT) }
            ?.getInteger(MediaFormat.KEY_CHANNEL_COUNT)

    fun meta(file: File, key: Int): String? {
        val r = MediaMetadataRetriever()
        try {
            r.setDataSource(file.absolutePath)
            return r.extractMetadata(key)
        } finally {
            r.release()
        }
    }

    fun durationMs(file: File): Long = checkNotNull(meta(file, MediaMetadataRetriever.METADATA_KEY_DURATION)).toLong()

    fun frameCount(file: File): Int? = meta(file, MediaMetadataRetriever.METADATA_KEY_VIDEO_FRAME_COUNT)?.toIntOrNull()

    /** Streams [file] and returns true when the bytes of [ascii] occur anywhere in it. Latin-1, so "©xyz" is the atom byte A9. */
    fun containsBytes(file: File, ascii: String): Boolean {
        val needle = ascii.toByteArray(Charsets.ISO_8859_1)
        val buf = ByteArray(64 * 1024)
        var carry = ByteArray(0)
        file.inputStream().buffered().use { input ->
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                val window = carry + buf.copyOf(n)
                if (indexOf(window, needle) >= 0) return true
                carry = window.copyOfRange(max(0, window.size - (needle.size - 1)), window.size)
            }
        }
        return false
    }

    /** When the sound first gets loud, in ms, as an ordinary decoder plays it. */
    fun soundStartMs(file: File): Long {
        val extractor = MediaExtractor()
        extractor.setDataSource(file.absolutePath)
        val track = (0 until extractor.trackCount).first {
            extractor.getTrackFormat(it).getString(MediaFormat.KEY_MIME).orEmpty().startsWith("audio/")
        }
        val format = extractor.getTrackFormat(track)
        extractor.selectTrack(track)
        val codec = MediaCodec.createDecoderByType(checkNotNull(format.getString(MediaFormat.KEY_MIME)))
        try {
            codec.configure(format, null, null, 0)
            codec.start()
            val info = MediaCodec.BufferInfo()
            while (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM == 0) {
                val input = codec.dequeueInputBuffer(1_000)
                if (input >= 0) {
                    val size = extractor.readSampleData(checkNotNull(codec.getInputBuffer(input)), 0)
                    val end = if (size < 0) MediaCodec.BUFFER_FLAG_END_OF_STREAM else 0
                    codec.queueInputBuffer(input, 0, maxOf(size, 0), maxOf(extractor.sampleTime, 0), end)
                    extractor.advance()
                }
                val output = codec.dequeueOutputBuffer(info, 1_000)
                if (output < 0) continue
                val sound = checkNotNull(codec.getOutputBuffer(output)).order(ByteOrder.nativeOrder()).asShortBuffer()
                val loud = (0 until info.size / 2).firstOrNull { abs(sound.get(it).toInt()) > 4_000 }
                if (loud != null) {
                    val rate = codec.outputFormat.getInteger(MediaFormat.KEY_SAMPLE_RATE)
                    val channels = codec.outputFormat.getInteger(MediaFormat.KEY_CHANNEL_COUNT)
                    return (info.presentationTimeUs + loud / channels * 1_000_000L / rate) / 1000
                }
                codec.releaseOutputBuffer(output, false)
            }
            error("no sound in ${file.name}")
        } finally {
            codec.release()
            extractor.release()
        }
    }

    /** The marker bytes of the parts before the picture data of a JPEG. */
    fun jpegParts(file: File): List<Int> {
        val bytes = file.readBytes()
        val parts = mutableListOf<Int>()
        var at = 2
        while (bytes[at + 1] != START_OF_SCAN) {
            parts += bytes[at + 1].toInt() and 0xff
            at += 2 + ((bytes[at + 2].toInt() and 0xff) shl 8) + (bytes[at + 3].toInt() and 0xff)
        }
        return parts
    }

    fun decodePoster(file: File): Bitmap = checkNotNull(BitmapFactory.decodeFile(file.absolutePath)) {
        "poster ${file.name} does not decode"
    }

    private fun trackFormats(file: File): List<MediaFormat> {
        val ex = MediaExtractor()
        try {
            ex.setDataSource(file.absolutePath)
            return (0 until ex.trackCount).map { ex.getTrackFormat(it) }
        } finally {
            ex.release()
        }
    }

    private fun sample(bitmap: Bitmap, fx0: Double, fy0: Double, fx1: Double, fy1: Double): IntArray {
        var r = 0L
        var g = 0L
        var b = 0L
        var n = 0
        for (j in 0 until GRID) for (i in 0 until GRID) {
            val x = (bitmap.width * (fx0 + (fx1 - fx0) * (i + 0.5) / GRID)).roundToInt().coerceIn(0, bitmap.width - 1)
            val y = (bitmap.height * (fy0 + (fy1 - fy0) * (j + 0.5) / GRID)).roundToInt().coerceIn(0, bitmap.height - 1)
            val p = bitmap.getPixel(x, y)
            r += Color.red(p)
            g += Color.green(p)
            b += Color.blue(p)
            n++
        }
        return intArrayOf((r / n).toInt(), (g / n).toInt(), (b / n).toInt())
    }

    private fun nearest(rgb: IntArray): Char {
        var best = '?'
        var bestDistance = Double.MAX_VALUE
        for ((name, ref) in REFERENCE) {
            val d = sqrt(
                ((rgb[0] - ref[0]) * (rgb[0] - ref[0]) +
                    (rgb[1] - ref[1]) * (rgb[1] - ref[1]) +
                    (rgb[2] - ref[2]) * (rgb[2] - ref[2])).toDouble(),
            )
            if (d < bestDistance) {
                bestDistance = d
                best = name
            }
        }
        return if (bestDistance <= TOLERANCE) best else '?'
    }

    private fun indexOf(hay: ByteArray, needle: ByteArray): Int {
        if (needle.isEmpty()) return 0
        outer@ for (i in 0..hay.size - needle.size) {
            for (k in needle.indices) if (hay[i + k] != needle[k]) continue@outer
            return i
        }
        return -1
    }

    companion object {
        const val TAG = "JUSTUS_ANDROID"
        private const val GRID = 5
        private const val TOLERANCE = 170.0
        private const val START_OF_SCAN: Byte = 0xda.toByte()
        private val REFERENCE = listOf(
            'R' to intArrayOf(255, 0, 0),
            'G' to intArrayOf(0, 255, 0),
            'B' to intArrayOf(0, 0, 255),
            'W' to intArrayOf(255, 255, 255),
        )
    }
}
