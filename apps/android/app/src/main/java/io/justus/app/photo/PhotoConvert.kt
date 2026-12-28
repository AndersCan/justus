package io.justus.app.photo

import android.graphics.Bitmap
import android.graphics.Gainmap
import android.graphics.ImageDecoder
import android.graphics.PixelFormat
import android.os.Build
import android.util.Log
import androidx.annotation.RequiresApi
import java.io.File
import java.io.IOException
import java.util.UUID

internal enum class ConvertResult(val code: String) { MADE("made"), CANNOT("cannot"), LATER("later") }

/**
 * Turns a photo another phone cannot show into an upright JPEG of the same size, without its EXIF.
 * Decoding and encoding keep the HDR layer of a JPEG since Android 14. No Android version is known to
 * read the grey layer of an iPhone HEIC, so that one ends as `cannot`.
 */
internal class PhotoConvert(private val cacheDir: File) {
    private val workDir = File(cacheDir, "convert")

    /** Removes what a conversion left that never ended because the app was killed. */
    fun clear() {
        workDir.deleteRecursively()
    }

    /** Not for the main thread. [path] and [out] must be in the cache. There is no [out] unless this answers `made`. */
    fun toJpeg(path: String, out: String, hdr: Boolean, inTime: () -> Boolean = { true }): ConvertResult {
        val source = insideFolder(cacheDir, path)
        val dest = insideFolder(cacheDir, out)
        if (source == null || dest == null || source == dest) return ConvertResult.CANNOT
        workDir.mkdirs()
        dest.delete()
        val made = File(workDir, "${UUID.randomUUID()}.jpg")
        try {
            write(source, made, hdr)
            if (inTime() && made.renameTo(dest)) return ConvertResult.MADE
            return ConvertResult.LATER
        } catch (e: Exception) {
            Log.w(TAG, "Could not convert a photo", e)
            return resultOf(e, cacheDir.usableSpace)
        } catch (e: OutOfMemoryError) {
            Log.w(TAG, "Out of memory converting a photo", e)
            return resultOf(e, cacheDir.usableSpace)
        } finally {
            made.delete()
        }
    }

    private fun write(source: File, made: File, hdr: Boolean) {
        val photo = decode(source, keepLayer = hdr)
        try {
            if (hdr) requireLayer(photo)
            made.outputStream().use { out ->
                check(photo.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)) { "JPEG encode failed" }
            }
        } finally {
            photo.recycle()
        }
        // Since Android 15 the system adds an EXIF block to both pictures, holding only a version.
        val parts = JpegParts(made.readBytes())
        if (parts.hasExif) made.outputStream().use(parts::writeWithoutExif)
        if (hdr) requireLayerIn(made)
    }

    private fun requireLayerIn(made: File) {
        val parts = JpegParts(made.readBytes())
        check(hasNeededLayers(Build.VERSION.SDK_INT, parts.hasGoogleLayer, parts.hasIsoLayer)) { "HDR layer missing" }
        val readBack = decode(made, keepLayer = true)
        try {
            requireLayer(readBack)
        } finally {
            readBack.recycle()
        }
    }

    private fun requireLayer(photo: Bitmap) {
        val canCarry = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
        val layer = if (canCarry) photo.gainmap else null
        if (!canCarry || layer == null || !brightens(layer)) throw IOException("no HDR layer")
    }

    @RequiresApi(Build.VERSION_CODES.UPSIDE_DOWN_CAKE)
    private fun brightens(layer: Gainmap): Boolean {
        if (layer.displayRatioForFullHdr <= 1f || layer.ratioMax.none { it > 1f }) return false
        val pixels = layer.gainmapContents
        val row = IntArray(pixels.width)
        val spread = Spread()
        return (0 until pixels.height).any { y ->
            pixels.getPixels(row, 0, row.size, 0, y, row.size, 1)
            spread.add(row)
            !spread.isFlat
        }
    }

    /**
     * All pixels, already turned upright. A post-processor makes the system pass over the HDR layer and changes nothing
     * else (`ImageDecoder.cpp`, the same from Android 10 to 17). Android 16 cannot read the layer an iPhone adds since
     * iOS 18, and without this it refuses the whole photo.
     */
    private fun decode(file: File, keepLayer: Boolean): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
            require(info.size.width.toLong() * info.size.height <= MAX_PIXELS) { "too many pixels" }
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            if (!keepLayer) decoder.setPostProcessor { PixelFormat.UNKNOWN }
        }

    private companion object {
        const val TAG = "JUSTUS_ANDROID"
        const val QUALITY = 90
        const val MAX_PIXELS = 52_000_000L
    }
}

/**
 * What a failed conversion says about the photo: nothing when memory or space ran out. A full disk shows
 * only in [freeBytes], since the JPEG encoder does not say why it failed.
 */
internal fun resultOf(failure: Throwable, freeBytes: Long): ConvertResult {
    val isPassing = failure is OutOfMemoryError || freeBytes < NEARLY_FULL_BYTES
    return if (isPassing) ConvertResult.LATER else ConvertResult.CANNOT
}

private const val NEARLY_FULL_BYTES = 16L * 1024 * 1024

/**
 * Whether a written file has every form of the HDR layer that this Android version writes.
 * `Bitmap.compress` writes Google's form on Android 14, and Google's and the ISO form since 15
 * (`SkJpegGainmapEncoder.cpp` in the system's sources).
 */
internal fun hasNeededLayers(sdk: Int, google: Boolean, iso: Boolean): Boolean =
    google && (iso || sdk < Build.VERSION_CODES.VANILLA_ICE_CREAM)

/** The file at the absolute [path] when it is inside [folder], links and `..` followed. Else null. */
internal fun insideFolder(folder: File, path: String): File? {
    if (!File(path).isAbsolute) return null
    val file = try {
        File(path).canonicalFile
    } catch (e: IOException) {
        return null
    }
    return file.takeIf { it.path.startsWith(folder.canonicalPath + File.separator) }
}

/** Whether pixels differ at all. A layer with the same value everywhere has no highlights in it. */
internal class Spread {
    private val lowest = IntArray(CHANNELS) { 255 }
    private val highest = IntArray(CHANNELS)

    val isFlat: Boolean get() = (0 until CHANNELS).none { highest[it] - lowest[it] >= VISIBLE_STEPS }

    /** Adds ARGB pixels. A layer in grey keeps its values in the alpha channel, so that one counts too. */
    fun add(pixels: IntArray) {
        for (pixel in pixels) {
            for (channel in 0 until CHANNELS) {
                val value = pixel ushr (8 * channel) and 0xff
                if (value < lowest[channel]) lowest[channel] = value
                if (value > highest[channel]) highest[channel] = value
            }
        }
    }

    private companion object {
        const val CHANNELS = 4

        /** Less than this can come from the JPEG compression alone. */
        const val VISIBLE_STEPS = 4
    }
}
