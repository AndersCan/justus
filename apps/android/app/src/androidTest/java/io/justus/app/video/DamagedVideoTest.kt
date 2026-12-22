package io.justus.app.video

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.RandomAccessFile
import kotlin.math.abs

/** A video that lost a part must be refused, never added as if it were whole. */
@RunWith(AndroidJUnit4::class)
class DamagedVideoTest {
    private val bench = ClipBench()

    @Before
    fun setUp() = bench.clean()

    @After
    fun tearDown() = bench.clean()

    /** What the person gets: the error, or the length of the copy that would be added. */
    private fun fate(clip: String, remux: Boolean, damage: (File) -> Unit): String {
        val staged = bench.stage(clip)
        damage(staged.source)
        val source = try {
            bench.probe(staged, "damaged")
        } catch (e: VideoFailure) {
            return "${e.error}"
        }
        val request = if (remux) bench.remuxRequest() else bench.request(source)
        return when (val outcome = bench.shrink(staged, source, request)) {
            is ShrinkOutcome.Failed -> "${outcome.error}"
            is ShrinkOutcome.Done -> {
                val (video, _) = bench.keep(outcome, "damaged")
                "${source.durationMs} ms became ${bench.durationMs(video)} ms"
            }
        }
    }

    private fun fates(clip: String, damage: (File) -> Unit): List<String> =
        listOf(false, true).map { remux -> fate(clip, remux, damage) }

    private fun cutTo(share: Double): (File) -> Unit = { file ->
        RandomAccessFile(file, "rw").use { it.setLength((it.length() * share).toLong()) }
    }

    @Test
    fun cutFilesAreUnreadable() {
        val refused = List(2) { "${VideoError.UNREADABLE}" }
        val wanted = listOf(0.5, 0.95, 0.995).associateWith { refused }
        assertEquals(wanted, wanted.keys.associateWith { fates("index-first.mp4", cutTo(it)) })
        assertEquals(refused, fates("short-sound.mp4", cutTo(0.95)))
    }

    @Test
    fun lastFrameThatStaysLongIsNoLostEnd() {
        for (remux in listOf(false, true)) {
            val fate = fate("still-end.mp4", remux) {}
            assertTrue("remux=$remux: $fate", "became" in fate)
        }
    }

    @Test
    fun soundThatEndsBeforeThePictureIsKept() {
        for (remux in listOf(false, true)) {
            val staged = bench.stage("short-sound.mp4")
            val source = bench.probe(staged, "short-sound")
            val request = if (remux) bench.remuxRequest() else bench.request(source)
            val outcome = bench.shrink(staged, source, request)
            assertTrue("remux=$remux: $outcome", outcome is ShrinkOutcome.Done)
            val (video, _) = bench.keep(outcome, "short-sound-$remux")
            assertTrue(abs(bench.durationMs(video) - 10_000) < 200)
        }
    }
}
