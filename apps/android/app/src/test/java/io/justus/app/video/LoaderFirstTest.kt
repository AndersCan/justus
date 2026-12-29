package io.justus.app.video

import androidx.media3.transformer.AssetLoader
import androidx.media3.transformer.ProgressHolder
import com.google.common.collect.ImmutableMap
import org.junit.Assert.assertEquals
import org.junit.Test

class LoaderFirstTest {
    private class CountingLoader : AssetLoader {
        var starts = 0
        var releases = 0

        override fun start() {
            starts++
        }

        override fun getProgress(progressHolder: ProgressHolder): Int = 7

        override fun getDecoderNames(): ImmutableMap<Int, String> = ImmutableMap.of(1, "aac")

        override fun release() {
            releases++
            throw IllegalStateException("release failed")
        }
    }

    @Test
    fun releasesOnceAndPassesTheRestOn() {
        val counting = CountingLoader()
        val loader = ReleasedOnce(counting)
        loader.start()
        repeat(3) { runCatching { loader.release() } }
        assertEquals(listOf(1, 1), listOf(counting.starts, counting.releases))
        assertEquals(7, loader.getProgress(ProgressHolder()))
        assertEquals("aac", loader.decoderNames[1])
    }
}
