package io.justus.app.photo

import android.graphics.ImageDecoder
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException

/** Only for the trial: writes to the log which files convert, in this order and twice. Never fails. */
@RunWith(AndroidJUnit4::class)
class HeicCompareTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val cache = File(instrumentation.targetContext.cacheDir, "heic-compare")

    @Test
    fun compare() {
        val iphone = asset("heic/iphone-13-pro.heic")
        val isoLayer = asset("heic/iso-layer.heic")
        val files = listOf(
            "iphone" to iphone,
            "iso-layer" to isoLayer,
            "tiles" to asset("heic/12mp.heic"),
            "tiles-48mp" to asset("heic/48mp.heic"),
            "ten-bits" to asset("heic/12mp-10-bit.heic"),
            "one-piece-48mp" to asset("heic/48mp-one-piece.heic"),
            "iphone-again" to iphone,
        )
        for (round in 1..2) {
            for ((name, bytes) in files) {
                convert("$round $name", bytes)
                decodeWithLayer("$round $name", bytes)
            }
        }
        cache.deleteRecursively()
    }

    /** Run by itself just after a restart (`-e afterBoot 1`): how often each file fails, and until when. */
    @Test
    fun afterBoot() {
        assumeTrue(InstrumentationRegistry.getArguments().getString("afterBoot") != null)
        val names = listOf("iphone-13-pro.heic", "iso-layer.heic", "12mp.heic")
        val answers = names.associateWith { mutableListOf<ConvertResult>() }
        val from = SystemClock.elapsedRealtime()
        cache.mkdirs()
        while (SystemClock.elapsedRealtime() - from < AFTER_BOOT_MS) {
            for ((name, soFar) in answers) {
                val photo = File(cache, "photo.heic").apply { writeBytes(asset("heic/$name")) }
                val at = SystemClock.elapsedRealtime() / 1000
                val result = PhotoConvert(cache).toJpeg(photo.path, File(cache, "out.jpg").path, hdr = false)
                soFar += result
                if (result != ConvertResult.MADE) Log.i(TAG, "BOOT $name: ${result.code} at $at s after boot")
            }
        }
        for ((name, all) in answers) {
            val failed = all.count { it != ConvertResult.MADE }
            val since = "from ${from / 1000} s after boot"
            Log.i(TAG, "BOOT $name on Android ${Build.VERSION.RELEASE}: $failed of ${all.size} failed, $since")
        }
        cache.deleteRecursively()
    }

    private fun convert(name: String, bytes: ByteArray) {
        cache.mkdirs()
        val photo = File(cache, "photo.heic").apply { writeBytes(bytes) }
        Log.i(TAG, "COMPARE $name starts")
        val started = SystemClock.elapsedRealtime()
        val result = PhotoConvert(cache).toJpeg(photo.path, File(cache, "out.jpg").path, hdr = false)
        Log.i(TAG, "COMPARE $name: ${result.code} in ${SystemClock.elapsedRealtime() - started} ms")
    }

    /** As `PhotoConvert` does when the HDR layer must stay. */
    private fun decodeWithLayer(name: String, bytes: ByteArray) {
        val photo = File(cache, "photo.heic").apply { writeBytes(bytes) }
        val started = SystemClock.elapsedRealtime()
        val answer = try {
            val picture = ImageDecoder.decodeBitmap(ImageDecoder.createSource(photo)) { decoder, _, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            }
            "made ${picture.width} x ${picture.height}, ${picture.colorSpace?.name}".also { picture.recycle() }
        } catch (e: IOException) {
            "cannot, ${e.message}"
        } catch (e: OutOfMemoryError) {
            "later, ${e.message}"
        }
        Log.i(TAG, "COMPARE $name, with layer: $answer in ${SystemClock.elapsedRealtime() - started} ms")
    }

    private fun asset(name: String) = instrumentation.context.assets.open(name).use { it.readBytes() }

    private companion object {
        const val TAG = "JUSTUS_ANDROID"
        const val AFTER_BOOT_MS = 60_000L
    }
}
