package io.justus.app.video

import android.graphics.Bitmap
import android.graphics.Color
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.math.abs

@RunWith(AndroidJUnit4::class)
class VideoShrinkOutputTest {
    private companion object {
        const val APP1_EXIF_OR_XMP = 0xe1
        const val APP13_IPTC = 0xed
        const val COMMENT = 0xfe
    }

    private val bench = ClipBench()

    @Before
    fun setUp() = bench.clean()

    @After
    fun tearDown() = bench.clean()

    /** Logs the outcome, asserts Done, and keeps the output and poster. */
    private fun done(outcome: ShrinkOutcome, name: String, inBytes: Long): Pair<File, File> {
        bench.log(name, inBytes, outcome)
        assertTrue("$name: $outcome", outcome is ShrinkOutcome.Done)
        val kept = bench.keep(outcome, name)
        bench.assertNoBigFree(kept.first)
        return kept
    }

    @Test
    fun cornersStayUprightForEveryRotation() {
        // Stored quarters TL=R TR=G BL=B BR=W; displayed order after the display-matrix rotation.
        val expected = mapOf(0 to "RGBW", 90 to "GWRB", 180 to "WBGR", 270 to "BRWG")
        for ((deg, order) in expected) {
            val name = "corners-$deg"
            val staged = bench.stage("$name.mp4")
            val source = bench.probe(staged, name)
            val swapped = deg == 90 || deg == 270
            assertEquals("$name probe width", if (swapped) 360 else 640, source.width)
            assertEquals("$name probe height", if (swapped) 640 else 360, source.height)

            val srcFrame = bench.frameAt(staged.source, 0)
            assertEquals("$name source quarters", order, bench.quarterColours(srcFrame))

            val outcome = bench.shrink(staged, source, bench.request(source))
            val (video, poster) = done(outcome, name, staged.source.length())

            val outFrame = bench.frameAt(video, 0)
            assertEquals("$name output size", srcFrame.width, outFrame.width)
            assertEquals("$name output size", srcFrame.height, outFrame.height)
            assertEquals("$name output quarters", order, bench.quarterColours(outFrame))
            assertEquals("$name poster quarters", order, bench.quarterColours(bench.decodePoster(poster)))
        }
    }

    @Test
    fun silentClipKeepsOnlyVideo() {
        val staged = bench.stage("silent.mp4")
        val source = bench.probe(staged, "silent")
        assertEquals("source tracks", 1, bench.trackMimes(staged.source).size)
        val (video, _) = done(bench.shrink(staged, source, bench.request(source)), "silent", staged.source.length())
        val mimes = bench.trackMimes(video)
        assertEquals("output tracks $mimes", 1, mimes.size)
        assertTrue(mimes.single().startsWith("video/"))
    }

    @Test
    fun fps60HalvedToThirty() {
        val staged = bench.stage("fps60.mp4")
        val source = bench.probe(staged, "fps60")
        val fps = checkNotNull(source.fps) { "probe fps" }
        assertEquals(60.0, fps, 2.0)

        val (video, _) = done(bench.shrink(staged, source, bench.request(source)), "fps60", staged.source.length())
        val frames = checkNotNull(bench.frameCount(video)) { "frame count" }
        val outMs = bench.durationMs(video)
        val srcMs = bench.durationMs(staged.source)
        assertTrue("duration src=$srcMs out=$outMs", abs(outMs - srcMs) <= 150)
        assertTrue("frames=$frames over ${outMs}ms", frames <= 31.0 * (outMs / 1000.0))
    }

    @Test
    fun surroundDownmixedToStereoOrLess() {
        val staged = bench.stage("surround.mp4")
        val source = bench.probe(staged, "surround")
        val (video, _) = done(bench.shrink(staged, source, bench.request(source)), "surround", staged.source.length())
        val channels = checkNotNull(bench.audioChannels(video)) { "output audio channels" }
        assertTrue("channels=$channels", channels <= 2)
    }

    @Test
    fun trimmedEditListRejectedByRemuxAndHonouredByEncode() {
        val remuxStaged = bench.stage("trimmed.mp4")
        val remuxSource = bench.probe(remuxStaged, "trimmed")
        assertEquals(true, remuxSource.hasTrimEdit)
        val remux = bench.shrink(remuxStaged, remuxSource, bench.remuxRequest())
        bench.log("trimmed-remux", remuxStaged.source.length(), remux)
        assertTrue("remux: $remux", remux is ShrinkOutcome.Failed)
        assertEquals(VideoError.UNSUPPORTED_SOURCE, (remux as ShrinkOutcome.Failed).error)

        val staged = bench.stage("trimmed.mp4")
        val source = bench.probe(staged, "trimmed")
        val (video, _) = done(bench.shrink(staged, source, bench.request(source)), "trimmed", staged.source.length())
        for (ms in listOf(0L, 500L, 1000L)) {
            val frame = bench.frameAt(video, ms * 1000)
            assertNotEquals("red at ${ms}ms", 'R', bench.dominant(frame))
        }
    }

    @Test
    fun taggedMetadataStrippedByEncodeAndRemux() {
        val banned = listOf("59.9139", "+59", "GPS-MARKER", "TestPhone-7", "©xyz", "loci")
        val probeStaged = bench.stage("tagged.mp4")
        assertTrue("source carries location", bench.containsBytes(probeStaged.source, "59.9139"))
        assertTrue("source carries model", bench.containsBytes(probeStaged.source, "TestPhone-7"))

        for (remux in listOf(false, true)) {
            val tag = if (remux) "remux" else "encode"
            val name = "tagged-$tag"
            val staged = bench.stage("tagged.mp4")
            val source = bench.probe(staged, name)
            val req = if (remux) bench.remuxRequest() else bench.request(source)
            val (video, _) = done(bench.shrink(staged, source, req), name, staged.source.length())

            val mimes = bench.trackMimes(video)
            assertEquals("$tag video tracks $mimes", 1, mimes.count { it.startsWith("video/") })
            assertEquals("$tag audio tracks $mimes", 1, mimes.count { it.startsWith("audio/") })
            for (s in banned) assertFalse("$tag output contains $s", bench.containsBytes(video, s))
            assertNull("$tag location", bench.meta(video, MediaMetadataRetriever.METADATA_KEY_LOCATION))
        }
    }

    @Test
    fun textStoredInFramesIsLeftOut() {
        val asset = bench.stage("frame-text.mp4").source
        assertTrue("source carries the text", bench.containsBytes(asset, "GPS-MARKER"))
        for ((name, video, _) in encodedAndCopied("frame-text")) {
            assertFalse("$name carries the text", bench.containsBytes(video, "GPS-MARKER"))
            assertFalse("$name carries encoder text", bench.containsBytes(video, "x264"))
            assertEquals("$name quarters", "RGBW", bench.quarterColours(bench.frameAt(video, 1_000_000)))
            assertEquals("$name frames", 60, bench.frameCount(video))
        }
    }

    @Test
    fun twoHiddenFramesAreNeverShared() {
        val copyStaged = bench.stage("short-trim.mp4")
        val copy = bench.shrink(copyStaged, bench.probe(copyStaged, "short-trim"), bench.remuxRequest())
        bench.log("short-trim-remux", copyStaged.source.length(), copy)
        assertTrue("remux: $copy", copy is ShrinkOutcome.Failed)
        assertEquals(VideoError.UNSUPPORTED_SOURCE, (copy as ShrinkOutcome.Failed).error)

        val staged = bench.stage("short-trim.mp4")
        val source = bench.probe(staged, "short-trim")
        val encode = bench.shrink(staged, source, bench.request(source))
        val (video, _) = done(encode, "short-trim", staged.source.length())
        assertEquals("nothing hidden", false, Mp4Facts.hasTrimEdit(video))
        assertEquals("frames", 60, bench.frameCount(video))
        assertEquals("first frame", 'G', bench.dominant(bench.frameAt(video, 0)))
    }

    @Test
    fun reorderedFramesStayWithTheirSound() {
        val original = bench.stage("reordered.mp4").source
        val sourceSoundMs = bench.soundStartMs(original)
        for ((name, video, _) in encodedAndCopied("reordered")) {
            val soundMs = bench.soundStartMs(video)
            bench.log("VIDEO $name sound source=$sourceSoundMs out=$soundMs")
            assertTrue("$name is dark before 1 s", isDark(bench.frameAt(video, 967_000)))
            assertFalse("$name is white at 1 s", isDark(bench.frameAt(video, 1_000_000)))
            assertTrue("$name sound at $soundMs, was $sourceSoundMs", abs(soundMs - sourceSoundMs) < 33)
            assertEquals("$name frames", 60, bench.frameCount(video))
        }
    }

    @Test
    fun timedMetadataTrackIsLeftOut() {
        val asset = bench.stage("gps-track.mp4").source
        assertTrue("source has the track", bench.containsBytes(asset, "gpmd"))
        for ((name, video, _) in encodedAndCopied("gps-track")) {
            for (text in listOf("gpmd", "GPS-MARKER")) assertFalse("$name has $text", bench.containsBytes(video, text))
            assertEquals("$name tracks", 2, bench.trackMimes(video).size)
        }
    }

    @Test
    fun posterHoldsOnlyAPicture() {
        for ((name, _, poster) in encodedAndCopied("tagged")) {
            val parts = bench.jpegParts(poster)
            bench.log("VIDEO $name poster parts=${parts.map { it.toString(16) }}")
            for (part in listOf(APP1_EXIF_OR_XMP, APP13_IPTC, COMMENT)) {
                assertFalse("$name poster part ${part.toString(16)}", part in parts)
            }
            for (text in listOf("Exif", "59.9139", "TestPhone-7")) {
                assertFalse("$name poster has $text", bench.containsBytes(poster, text))
            }
        }
    }

    private data class Shared(val name: String, val video: File, val poster: File)

    private fun encodedAndCopied(clip: String): List<Shared> = listOf("encode", "remux").map { mode ->
        val staged = bench.stage("$clip.mp4")
        val name = "$clip-$mode"
        val source = bench.probe(staged, name)
        val request = if (mode == "remux") bench.remuxRequest() else bench.request(source)
        val (video, poster) = done(bench.shrink(staged, source, request), name, staged.source.length())
        Shared(name, video, poster)
    }

    private fun isDark(frame: Bitmap): Boolean = Color.red(frame.getPixel(frame.width / 2, frame.height / 2)) < 128

    @Test
    fun remuxCopiesCornersWithoutReencoding() {
        val staged = bench.stage("corners-90.mp4")
        val source = bench.probe(staged, "corners-90")
        val outcome = bench.shrink(staged, source, bench.remuxRequest())
        val (video, _) = done(outcome, "corners-90-remux", staged.source.length())
        assertEquals("copy", (outcome as ShrinkOutcome.Done).result.encoder)
        assertEquals("GWRB", bench.quarterColours(bench.frameAt(video, 0)))
    }

    @Test
    fun hdrHlgIsConvertedOrRefused() {
        val staged = bench.stage("hdr-hlg.mp4")
        val source = bench.probe(staged, "hdr-hlg")
        val outcome = bench.shrink(staged, source, bench.request(source))
        when (outcome) {
            is ShrinkOutcome.Done -> {
                val (video, _) = done(outcome, "hdr", staged.source.length())
                val fmt: MediaFormat = checkNotNull(bench.videoFormat(video)) { "output video format" }
                assertEquals("video/avc", fmt.getString(MediaFormat.KEY_MIME))
                val transfer = if (fmt.containsKey(MediaFormat.KEY_COLOR_TRANSFER)) {
                    fmt.getInteger(MediaFormat.KEY_COLOR_TRANSFER)
                } else {
                    -1
                }
                bench.log("VIDEO hdr done transfer=$transfer mime=video/avc")
                assertFalse("transfer $transfer is HLG or PQ",
                    transfer == MediaFormat.COLOR_TRANSFER_HLG || transfer == MediaFormat.COLOR_TRANSFER_ST2084)
            }
            is ShrinkOutcome.Failed -> {
                bench.log("VIDEO hdr failed ${outcome.error.code}")
                assertEquals(VideoError.CANNOT_CONVERT_HDR, outcome.error)
            }
            else -> fail("unexpected $outcome")
        }
    }

    @Test
    fun noiseClipStaysWithinBitrateBudget() {
        // "noise-high" is the High quality request: Full HD at 5 Mbit video, not the scaled HD rate.
        for (name in listOf("noise", "noise-high")) {
            val staged = bench.stage("noise.mp4")
            val source = bench.probe(staged, name)
            val req = if (name == "noise") {
                bench.request(source)
            } else {
                assertTrue("$name: source cannot encode 1080p", source.canEncode.short1080)
                ShrinkRequest(false, 1920, 1080, 5_000_000, 96_000, 30, 2f)
            }
            val (video, _) = done(bench.shrink(staged, source, req), name, staged.source.length())
            assertEquals("$name frame width", req.width, bench.frameAt(video, 0).width)
            assertEquals("$name frame height", req.height, bench.frameAt(video, 0).height)

            val csd = checkNotNull(bench.videoFormat(video)?.getByteBuffer("csd-0")) { "$name csd-0" }
            val bytes = ByteArray(csd.remaining()).also { csd.duplicate().get(it) }
            // Four-byte start code, then NAL header at 4, profile_idc at 5, constraint flags at 6, level_idc at 7.
            val profile = bytes[5].toInt() and 0xff
            val level = bytes[7].toInt() and 0xff
            bench.log("VIDEO $name sps profile=$profile level=$level")

            val seconds = source.durationMs / 1000.0
            val budget = (req.videoBitrate + req.audioBitrate) / 8.0 * seconds * 1.1 + 64_000
            assertTrue("$name out=${video.length()} budget=$budget", video.length() <= budget)
            assertTrue("$name out=${video.length()} src=${staged.source.length()}", video.length() < staged.source.length())
            assertEquals("$name moov first", true, Mp4Facts.moovFirst(video))
        }
    }

    @Test
    fun progressRisesToHundred() {
        val staged = bench.stage("noise.mp4")
        val source = bench.probe(staged, "noise")
        val outcome = bench.shrink(staged, source, bench.request(source))
        done(outcome, "noise-progress", staged.source.length())
        val p = bench.lastProgress
        assertTrue("progress empty", p.isNotEmpty())
        assertTrue("progress not strictly rising: $p", p.zipWithNext().all { (a, b) -> b > a })
        assertEquals("progress end: $p", 100, p.last())
    }

    @Test
    fun androidFixtureIsSmall() {
        val staged = bench.stage("corners-0.mp4")
        val source = bench.probe(staged, "corners-0")
        val req = ShrinkRequest(false, 640, 360, 500_000, 64_000, 30, 2f)
        val (video, _) = done(bench.shrink(staged, source, req), "fixture-android", staged.source.length())
        assertTrue("fixture bytes=${video.length()}", video.length() < 300_000)
    }
}
