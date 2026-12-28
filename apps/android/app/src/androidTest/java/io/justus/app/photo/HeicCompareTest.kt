package io.justus.app.photo

import android.graphics.ImageDecoder
import android.graphics.PixelFormat
import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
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
            "iso-layer-brand-hidden" to withoutLayerBrand(isoLayer),
            "tiles" to asset("heic/12mp.heic"),
            "tiles-48mp" to asset("heic/48mp.heic"),
            "ten-bits" to asset("heic/12mp-10-bit.heic"),
            "one-piece-48mp" to asset("heic/48mp-one-piece.heic"),
            "iphone-again" to iphone,
        )
        for (round in 1..2) {
            for ((name, bytes) in files) {
                convert("$round $name", bytes)
                decodeWithoutLayer("$round $name", bytes)
            }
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

    /** With a post-processor, even one that changes nothing, `ImageDecoder` leaves the HDR layer alone. */
    private fun decodeWithoutLayer(name: String, bytes: ByteArray) {
        val photo = File(cache, "photo.heic").apply { writeBytes(bytes) }
        val started = SystemClock.elapsedRealtime()
        val answer = try {
            val picture = ImageDecoder.decodeBitmap(ImageDecoder.createSource(photo)) { decoder, _, _ ->
                decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                decoder.setPostProcessor { PixelFormat.UNKNOWN }
            }
            "made ${picture.width} x ${picture.height}, ${picture.colorSpace?.name}".also { picture.recycle() }
        } catch (e: IOException) {
            "cannot, ${e.message}"
        } catch (e: OutOfMemoryError) {
            "later, ${e.message}"
        }
        Log.i(TAG, "COMPARE $name, post-processor: $answer in ${SystemClock.elapsedRealtime() - started} ms")
    }

    /** Android 16 looks for the newer HDR layer only when the file's first box names it. */
    private fun withoutLayerBrand(file: ByteArray): ByteArray {
        val at = String(file, Charsets.ISO_8859_1).indexOf("tmap")
        return file.copyOf().also { "mif1".toByteArray().copyInto(it, at) }
    }

    private fun asset(name: String) = instrumentation.context.assets.open(name).use { it.readBytes() }

    private companion object {
        const val TAG = "JUSTUS_ANDROID"
    }
}
