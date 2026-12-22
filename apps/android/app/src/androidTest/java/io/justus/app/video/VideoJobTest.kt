package io.justus.app.video

import android.os.Debug
import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.RandomAccessFile
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicLong
import java.util.concurrent.atomic.AtomicReference

@RunWith(AndroidJUnit4::class)
class VideoJobTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val app = inst.targetContext
    private val root = File(app.filesDir, "video-job-test")
    private val tag = "JUSTUS_ANDROID"
    private val waitSec = 300L
    private val extraBytes = 1_200_000_000L

    @After
    fun tearDown() {
        root.deleteRecursively()
    }

    private class Outcome {
        val count = AtomicInteger()
        val latch = CountDownLatch(1)
        val last = AtomicReference<ShrinkOutcome?>()

        fun record(o: ShrinkOutcome) {
            count.incrementAndGet()
            last.set(o)
            latch.countDown()
        }
    }

    private class Staging(val staged: Staged, val source: VideoSource)

    private class Box(val type: String, val offset: Long, val size: Long)

    private fun log(msg: String) {
        Log.i(tag, "VIDEO $msg")
    }

    private fun request(w: Int = 1280, h: Int = 720) = ShrinkRequest(
        remux = false, width = w, height = h,
        videoBitrate = 2_500_000, audioBitrate = 128_000, maxFps = 30, keyframeSeconds = 2f,
    )

    private fun stageAsset(asset: String): Staging {
        val files = VideoFiles(root)
        val staged = files.create()
        val sha = inst.context.assets.open("video/$asset").use { input ->
            (files.copyIn(input, staged.source, null) { false } as CopyResult.Copied).sha256
        }
        return Staging(staged, VideoProbe.read(staged.source, staged.id, asset, sha))
    }

    private fun startOnMain(shrink: VideoShrink, s: Staging, req: ShrinkRequest, onProgress: (Int) -> Unit, o: Outcome) {
        inst.runOnMainSync { shrink.start(s.staged, s.source, req, onProgress, o::record) }
    }

    @Test
    fun cancelEndsOnceCleansUpAndKeepsSource() {
        val s = stageAsset("noise.mp4")
        val shrink = VideoShrink(app)
        val o = Outcome()
        val progress = CountDownLatch(1)
        startOnMain(shrink, s, request(), { progress.countDown() }, o)
        progress.await(1, TimeUnit.SECONDS)
        inst.runOnMainSync { shrink.cancel(VideoError.CANCELLED) }
        assertTrue("cancel never ended", o.latch.await(waitSec, TimeUnit.SECONDS))
        Thread.sleep(2_000)
        assertEquals(1, o.count.get())
        val failed = o.last.get() as ShrinkOutcome.Failed
        assertEquals(VideoError.CANCELLED, failed.error)
        val leftovers = s.staged.dir.listFiles()!!.map { it.name }
            .filter { it.startsWith("video-") || it.startsWith("poster-") }
        assertTrue("left behind: $leftovers", leftovers.isEmpty())
        assertTrue(s.staged.source.exists())
        log("cancel leftovers=${leftovers.size} count=${o.count.get()}")

        val again = Outcome()
        startOnMain(shrink, s, request(), {}, again)
        assertTrue("retry never ended", again.latch.await(waitSec, TimeUnit.SECONDS))
        assertTrue("retry: ${again.last.get()}", again.last.get() is ShrinkOutcome.Done)
    }

    @Test
    fun closeWhileRunningEndsOnceAsInterrupted() {
        val s = stageAsset("noise.mp4")
        val shrink = VideoShrink(app)
        val o = Outcome()
        val progress = CountDownLatch(1)
        startOnMain(shrink, s, request(), { progress.countDown() }, o)
        progress.await(1, TimeUnit.SECONDS)
        inst.runOnMainSync { shrink.close() }
        assertTrue("close never ended", o.latch.await(waitSec, TimeUnit.SECONDS))
        Thread.sleep(2_000)
        assertEquals(1, o.count.get())
        val failed = o.last.get() as ShrinkOutcome.Failed
        assertEquals(VideoError.INTERRUPTED, failed.error)
    }

    @Test
    fun secondStartWhileRunningIsBusyAndFirstStillFinishes() {
        val s = stageAsset("corners-0.mp4")
        val shrink = VideoShrink(app)
        val first = Outcome()
        val second = Outcome()
        inst.runOnMainSync {
            shrink.start(s.staged, s.source, request(640, 360), {}, first::record)
            shrink.start(s.staged, s.source, request(640, 360), {}, second::record)
        }
        assertTrue("busy never answered", second.latch.await(waitSec, TimeUnit.SECONDS))
        assertEquals(VideoError.BUSY, (second.last.get() as ShrinkOutcome.Failed).error)
        assertTrue("first never ended", first.latch.await(waitSec, TimeUnit.SECONDS))
        assertTrue("first: ${first.last.get()}", first.last.get() is ShrinkOutcome.Done)
        assertEquals(1, first.count.get())
        assertEquals(1, second.count.get())
    }

    @Test
    fun biggerThanHeapFileEncodesWithinMemoryBudget() {
        root.mkdirs()
        assumeTrue(root.usableSpace >= 4L * 1024 * 1024 * 1024)
        val src = File(root, "big-src.mp4")
        val big = File(root, "big.mp4")
        inst.context.assets.open("video/big-4k.mp4").use { input -> src.outputStream().use { input.copyTo(it) } }
        buildBig(src, big)
        src.delete()
        assertTrue("big ${big.length()} not above heap ${Runtime.getRuntime().maxMemory()}",
            big.length() > Runtime.getRuntime().maxMemory())

        val startPss = Debug.getPss()
        val peak = AtomicLong(startPss)
        val sampling = AtomicBoolean(true)
        val sampler = Thread {
            while (sampling.get()) {
                peak.accumulateAndGet(Debug.getPss()) { a, b -> maxOf(a, b) }
                Thread.sleep(200)
            }
        }
        sampler.start()
        val result = try {
            encodeBig(big)
        } finally {
            sampling.set(false)
            sampler.join()
        }
        val delta = peak.get() - startPss
        log("big size=${big.length()} heapMax=${Runtime.getRuntime().maxMemory()} pssStartKb=$startPss " +
            "pssPeakKb=${peak.get()} deltaKb=$delta bytesOut=${result.bytes} encodeMs=${result.elapsedMs}")
        big.delete()
        assertTrue("pss delta $delta kB", delta < 300L * 1024)
    }

    private fun encodeBig(big: File): ShrinkResult {
        val files = VideoFiles(root)
        val staged = files.create()
        val sha = big.inputStream().use {
            (files.copyIn(it, staged.source, null) { false } as CopyResult.Copied).sha256
        }
        val source = VideoProbe.read(staged.source, staged.id, "big-4k.mp4", sha)
        val shrink = VideoShrink(app)
        val o = Outcome()
        inst.runOnMainSync { shrink.start(staged, source, request(), {}, o::record) }
        assertTrue("big encode never ended", o.latch.await(waitSec, TimeUnit.SECONDS))
        val outcome = o.last.get()
        assertTrue("big outcome $outcome", outcome is ShrinkOutcome.Done)
        return (outcome as ShrinkOutcome.Done).result
    }

    private fun buildBig(src: File, dst: File) {
        val boxes = topLevelBoxes(src)
        val moov = boxes.last()
        val mdat = boxes.first { it.type == "mdat" }
        assertEquals("moov", moov.type)
        assertEquals("mdat ends where moov starts", mdat.offset + mdat.size, moov.offset)
        val newMdatSize = mdat.size + extraBytes
        require(newMdatSize <= 0xFFFFFFFFL) { "mdat needs a 64-bit header" }
        RandomAccessFile(src, "r").use { input ->
            RandomAccessFile(dst, "rw").use { out ->
                copyRange(input, 0L, moov.offset, out)
                out.setLength(moov.offset + extraBytes)
                out.seek(mdat.offset)
                out.writeInt(newMdatSize.toInt())
                out.seek(out.length())
                copyRange(input, moov.offset, moov.size, out)
            }
        }
    }

    private fun copyRange(from: RandomAccessFile, start: Long, len: Long, to: RandomAccessFile) {
        from.seek(start)
        val buf = ByteArray(1 shl 20)
        var left = len
        while (left > 0) {
            val n = from.read(buf, 0, minOf(buf.size.toLong(), left).toInt())
            require(n > 0) { "short read" }
            to.write(buf, 0, n)
            left -= n
        }
    }

    private fun topLevelBoxes(f: File): List<Box> = RandomAccessFile(f, "r").use { raf ->
        val boxes = mutableListOf<Box>()
        var pos = 0L
        while (pos < raf.length()) {
            raf.seek(pos)
            var size = raf.readInt().toLong() and 0xffffffffL
            val type = ByteArray(4).also { raf.readFully(it) }.toString(Charsets.US_ASCII)
            when (size) {
                1L -> size = raf.readLong()
                0L -> size = raf.length() - pos
            }
            boxes += Box(type, pos, size)
            pos += size
        }
        boxes
    }
}
