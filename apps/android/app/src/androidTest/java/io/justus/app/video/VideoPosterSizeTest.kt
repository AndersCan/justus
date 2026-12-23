package io.justus.app.video

import android.graphics.Bitmap
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.random.Random

@RunWith(AndroidJUnit4::class)
class VideoPosterSizeTest {
    /** The backend refuses a larger poster: `VIDEO_LIMITS.posterBytes` in packages/core. */
    private val limit = 512 * 1024L

    @Test
    fun theLargestPosterFitsTheLimit() {
        val edge = VideoPoster.MAX_EDGE
        val random = Random(1)
        // Every colour of every pixel fully on or off: nothing compresses worse.
        val pixels = IntArray(edge * edge) {
            val red = if (random.nextBoolean()) 0xff0000 else 0
            val green = if (random.nextBoolean()) 0x00ff00 else 0
            val blue = if (random.nextBoolean()) 0x0000ff else 0
            0xff000000.toInt() or red or green or blue
        }
        val noise = Bitmap.createBitmap(pixels, edge, edge, Bitmap.Config.ARGB_8888)
        val file = File(InstrumentationRegistry.getInstrumentation().targetContext.cacheDir, "noise.jpg")
        try {
            VideoPoster.save(noise, file)
            Log.i("JUSTUS_ANDROID", "VIDEO poster of noise: ${file.length()} bytes")
            assertTrue("${file.length()} bytes", file.length() in 1..limit)
        } finally {
            file.delete()
            noise.recycle()
        }
    }
}
