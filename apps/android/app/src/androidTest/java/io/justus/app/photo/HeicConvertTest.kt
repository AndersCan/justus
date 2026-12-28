package io.justus.app.photo

import android.app.ActivityManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.ColorSpace
import android.graphics.ImageDecoder
import android.media.MediaCodecList
import android.os.Build
import android.os.Debug
import android.os.SystemClock
import android.util.Log
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.filters.SdkSuppress
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import kotlin.concurrent.thread
import kotlin.math.abs

/**
 * Whether this phone turns an iPhone's HEIC into a JPEG by itself. A phone with Android 14 or newer must. An older
 * one may fail, and then nothing may be left behind. `scripts/heic-files.mts` makes the files, except the real photo.
 */
@RunWith(AndroidJUnit4::class)
class HeicConvertTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val context = instrumentation.targetContext
    private val cache = File(context.cacheDir, "heic-test")
    private val photo = File(cache, "photo.heic")
    private val out = File(cache, "out.jpg")

    @Before
    fun start() {
        cleanUp()
        cache.mkdirs()
    }

    @After
    fun cleanUp() {
        cache.deleteRecursively()
    }

    /** Before Android 14 the system says yes to this question on every phone. */
    @Test
    @SdkSuppress(minSdkVersion = MUST_WORK_SDK)
    fun theDecoderIsThere() {
        val decoders = MediaCodecList(MediaCodecList.ALL_CODECS).codecInfos
            .filter { !it.isEncoder && it.supportedTypes.any { type -> type in HEIC_DECODER_TYPES } }
        Log.i(TAG, "HEIC decoders on ${Build.MODEL}, Android ${Build.VERSION.RELEASE}: ${decoders.map { it.name }}")
        assertTrue(ImageDecoder.isMimeTypeSupported("image/heic"))
        assertTrue(ImageDecoder.isMimeTypeSupported("image/heif"))
    }

    /** Taken with an iPhone 13 Pro, with Apple's HDR layer and Display P3 colours. */
    @Test
    fun aRealPhotoKeepsItsSizeAndColours() {
        convertOrSkip("iphone-13-pro.heic")
        assertSize(1512, 850)
        assertColour(Color.rgb(252, 207, 145), 1280f / 1512, 420f / 850)
        assertColour(Color.rgb(65, 100, 135), 220f / 1512, 480f / 850)
        assertColour(Color.rgb(128, 139, 157), 100f / 1512, 560f / 850)
    }

    /** The layer an iPhone adds since iOS 18. The picture is tiny and has no colour profile. */
    @Test
    fun aPhotoWithTheNewerLayerIsUpright() {
        convertOrSkip("iso-layer.heic")
        assertSize(96, 128)
        assertEquals(listOf("blue", "red", "green"), listOf(0.2f to 0.2f, 0.8f to 0.2f, 0.8f to 0.8f).map(::strongestAt))
    }

    @Test
    fun aPhotoOf12MegapixelsIsUprightWithItsColours() {
        convertOrSkip("12mp.heic")
        assertSize(3024, 4032)
        assertQuarters()
    }

    @Test
    fun aPhotoOf48MegapixelsFitsInMemory() {
        val dropped = convertOrSkip("48mp.heic")
        assertSize(6048, 8064)
        assertQuarters()
        // The system holds the picture once and the app once. Twice that leaves room for the rest of the phone.
        assertTrue("free memory dropped by $dropped MB", dropped < 4 * 6048L * 8064 * 4 / MB)
    }

    /** Not every decoder reads ten bits. */
    @Test
    fun aPhotoOfTenBitsIsRightOrLeavesNothing() {
        assumeTrue("not converted", convert("12mp-10-bit.heic").isMade)
        assertSize(3024, 4032)
        assertQuarters()
    }

    /** A picture this large in one piece is more than many decoders take. */
    @Test
    fun aPhotoTooLargeForTheDecoderIsRightOrLeavesNothing() {
        assumeTrue("not converted", convert("48mp-one-piece.heic").isMade)
        assertSize(8064, 6048)
        assertColour(displayP3(200, 60, 50), 0.5f, 0.5f)
    }

    @Test
    fun halfAFileLeavesNothing() {
        val whole = asset("iphone-13-pro.heic")
        photo.writeBytes(whole.copyOf(whole.size / 2))
        assertNotEquals(ConvertResult.MADE, PhotoConvert(cache).toJpeg(photo.path, out.path, hdr = false))
        assertNothingLeft()
    }

    private class Converted(val result: ConvertResult, val droppedMb: Long) {
        val isMade get() = result == ConvertResult.MADE
    }

    /** Fails when a phone that must convert the file does not. Answers by how many MB the phone's free memory dropped. */
    private fun convertOrSkip(name: String): Long {
        val converted = convert(name)
        if (Build.VERSION.SDK_INT >= MUST_WORK_SDK) assertEquals(ConvertResult.MADE, converted.result)
        assumeTrue("not converted", converted.isMade)
        return converted.droppedMb
    }

    private fun convert(name: String): Converted {
        photo.writeBytes(asset(name))
        val memory = MemoryWatch(context.getSystemService(ActivityManager::class.java))
        val started = SystemClock.elapsedRealtime()
        val result = try {
            PhotoConvert(cache).toJpeg(photo.path, out.path, hdr = false)
        } finally {
            memory.stop()
        }
        val tookMs = SystemClock.elapsedRealtime() - started
        val hasLayer = result == ConvertResult.MADE && JpegParts(out.readBytes()).hasGoogleLayer
        Log.i(
            TAG,
            "HEIC $name on ${Build.MODEL}, Android ${Build.VERSION.RELEASE}: ${result.code} in $tookMs ms, " +
                "app +${memory.appMb} MB, free memory -${memory.droppedMb} MB of ${memory.totalMb} MB, HDR layer $hasLayer",
        )
        assertTrue("took $tookMs ms", tookMs < HOST_TIMEOUT_MS)
        if (result != ConvertResult.MADE) assertNothingLeft()
        return Converted(result, memory.droppedMb)
    }

    private fun asset(name: String) = instrumentation.context.assets.open("heic/$name").use { it.readBytes() }

    private fun assertNothingLeft() {
        assertEquals(listOf(photo), cache.walk().filter { it.isFile }.toList())
    }

    private fun assertSize(width: Int, height: Int) {
        var size = 0 to 0
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(out)) { decoder, info, _ ->
            size = info.size.width to info.size.height
            decoder.setTargetSampleSize(SMALLER)
        }.recycle()
        assertEquals(width to height, size)
    }

    /** As `scripts/heic-files.mts` draws them: a missed or a double turn puts another colour in every corner. */
    private fun assertQuarters() {
        assertColour(displayP3(50, 80, 200), 0.2f, 0.2f)
        assertColour(displayP3(200, 60, 50), 0.8f, 0.2f)
        assertColour(displayP3(180, 180, 180), 0.2f, 0.8f)
        assertColour(displayP3(60, 170, 80), 0.8f, 0.8f)
    }

    private fun strongestAt(point: Pair<Float, Float>): String =
        listOf("red", "green", "blue").zip(colourAt(point.first, point.second)).maxBy { it.second }.first

    private fun assertColour(expected: Int, x: Float, y: Float) {
        val found = colourAt(x, y)
        val tolerance = if (Build.VERSION.SDK_INT >= FULL_RANGE_SDK) TOLERANCE else STRONG_CONTRAST_TOLERANCE
        val isNear = found.zip(partsOf(expected)).all { (a, b) -> abs(a - b) <= tolerance }
        assertTrue("at $x, $y: $found, not ${partsOf(expected)}", isNear)
    }

    /** The average around a point, given as parts of the width and the height. */
    private fun colourAt(x: Float, y: Float): List<Int> {
        val made = ImageDecoder.decodeBitmap(ImageDecoder.createSource(out)) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            if (info.size.width > LARGE) decoder.setTargetSampleSize(SMALLER)
        }
        val found = averageAround(made, (x * made.width).toInt(), (y * made.height).toInt())
        made.recycle()
        return found
    }

    /** `getPixels` answers in sRGB, whatever the colours of the picture are. */
    private fun averageAround(picture: Bitmap, x: Int, y: Int): List<Int> {
        val pixels = IntArray(SPOT * SPOT)
        picture.getPixels(pixels, 0, SPOT, x - SPOT / 2, y - SPOT / 2, SPOT, SPOT)
        val parts = pixels.map(::partsOf)
        return List(3) { channel -> parts.map { it[channel] }.average().toInt() }
    }

    private fun partsOf(colour: Int) = listOf(Color.red(colour), Color.green(colour), Color.blue(colour))

    private fun displayP3(red: Int, green: Int, blue: Int): Int {
        val space = ColorSpace.get(ColorSpace.Named.DISPLAY_P3)
        return Color.valueOf(red / 255f, green / 255f, blue / 255f, 1f, space).toArgb()
    }

    private companion object {
        const val TAG = "JUSTUS_ANDROID"
        const val MUST_WORK_SDK = 34
        const val MB = 1024 * 1024
        /** As in `ConvertHost`: the backend waits no longer. */
        const val HOST_TIMEOUT_MS = 120_000L
        const val LARGE = 2000
        const val SMALLER = 8
        const val SPOT = 16
        /** A picture that loses its Display P3 profile is off by more than this. */
        const val TOLERANCE = 10
        /** Before Android 14 the system takes the brightness for that of a video, 16 to 235: dark gets darker, light gets lighter. */
        const val FULL_RANGE_SDK = 34
        const val STRONG_CONTRAST_TOLERANCE = 22
        val HEIC_DECODER_TYPES = setOf("video/hevc", "image/vnd.android.heic")
    }
}

/**
 * The most memory in use until [stop]. The decoder runs in a process of the system, so what the app uses is only part
 * of it, and the drop in the phone's free memory counts too.
 */
private class MemoryWatch(private val manager: ActivityManager) {
    private val appAtStart = Debug.getPss()
    private val freeAtStart = info().availMem
    private var appPeak = appAtStart
    private var freeLowest = freeAtStart

    @Volatile
    private var isRunning = true
    private val sampler = thread {
        while (isRunning) {
            appPeak = maxOf(appPeak, Debug.getPss())
            freeLowest = minOf(freeLowest, info().availMem)
            Thread.sleep(20)
        }
    }

    val appMb get() = (appPeak - appAtStart) / 1024
    val droppedMb get() = (freeAtStart - freeLowest) / (1024 * 1024)
    val totalMb get() = info().totalMem / (1024 * 1024)

    fun stop() {
        isRunning = false
        sampler.join()
    }

    private fun info() = ActivityManager.MemoryInfo().also(manager::getMemoryInfo)
}
