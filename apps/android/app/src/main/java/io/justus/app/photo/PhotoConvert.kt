package io.justus.app.photo

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.graphics.PixelFormat
import android.util.Log
import java.io.File
import java.io.IOException
import java.util.UUID

internal enum class ConvertResult(val code: String) { MADE("made"), CANNOT("cannot"), LATER("later") }

/**
 * Turns a photo the page cannot show into an upright JPEG of the same size, for this phone's screen only. It has no
 * HDR: no Android version is known to read the grey HDR layer of an iPhone HEIC.
 */
internal class PhotoConvert(private val cacheDir: File) {
    private val workDir = File(cacheDir, "convert")

    /** Removes what a conversion left that never ended because the app was killed. */
    fun clear() {
        workDir.deleteRecursively()
    }

    /** Not for the main thread. [path] and [out] must be in the cache. There is no [out] unless this answers `made`. */
    fun toJpeg(path: String, out: String, inTime: () -> Boolean = { true }): ConvertResult {
        val source = insideFolder(cacheDir, path)
        val dest = insideFolder(cacheDir, out)
        if (source == null || dest == null || source == dest) return ConvertResult.CANNOT
        workDir.mkdirs()
        dest.delete()
        val made = File(workDir, "${UUID.randomUUID()}.jpg")
        try {
            write(source, made)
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

    private fun write(source: File, made: File) {
        val photo = decode(source)
        try {
            made.outputStream().use { out ->
                check(photo.compress(Bitmap.CompressFormat.JPEG, QUALITY, out)) { "JPEG encode failed" }
            }
        } finally {
            photo.recycle()
        }
    }

    /**
     * All pixels, already turned upright. A post-processor makes the system pass over the HDR layer and changes nothing
     * else (`ImageDecoder.cpp`, the same from Android 10 to 17). Android 16 cannot read the layer an iPhone adds since
     * iOS 18, and without this it refuses the whole photo.
     */
    private fun decode(file: File): Bitmap =
        ImageDecoder.decodeBitmap(ImageDecoder.createSource(file)) { decoder, info, _ ->
            require(info.size.width.toLong() * info.size.height <= MAX_PIXELS) { "too many pixels" }
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            decoder.setPostProcessor { PixelFormat.UNKNOWN }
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
