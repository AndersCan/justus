package io.justus.app.photo

import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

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
            "iphone-turned" to turned(iphone, 3),
            "iso-layer" to isoLayer,
            "iso-layer-not-turned" to turned(isoLayer, 0),
            "still" to asset("heic/12mp.heic"),
            "still-not-turned" to turned(asset("heic/12mp.heic"), 0),
            "still-48mp" to asset("heic/48mp.heic"),
            "still-shared" to asset("heic-compare/shared.heic"),
            "intra" to asset("heic-compare/intra.heic"),
            "intra-shared" to asset("heic-compare/intra-shared.heic"),
            "ten-bits" to asset("heic/12mp-10-bit.heic"),
            "one-piece-48mp" to asset("heic/48mp-one-piece.heic"),
            "iphone-again" to iphone,
        )
        for (round in 1..2) for ((name, bytes) in files) convert("$round $name", bytes)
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

    private fun turned(file: ByteArray, quarters: Int): ByteArray {
        val at = String(file, Charsets.ISO_8859_1).indexOf("irot")
        return file.copyOf().also { it[at + 4] = quarters.toByte() }
    }

    private fun asset(name: String) = instrumentation.context.assets.open(name).use { it.readBytes() }

    private companion object {
        const val TAG = "JUSTUS_ANDROID"
    }
}
