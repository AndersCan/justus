package io.justus.app.photo

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID

internal enum class Refusal { TOO_LARGE, NO_SPACE, UNREADABLE }

internal class OriginalRefused(val refusal: Refusal, cause: Throwable? = null) : Exception(refusal.name, cause)

/** Keeps picked photos byte for byte in [dir], for an album that shares originals. Plain Kotlin, so JVM tests can call it. */
internal class Originals(private val dir: File, private val freeBytes: () -> Long = dir::getUsableSpace) {

    /** Copies one photo into its own file. Throws [OriginalRefused], leaving no file behind. */
    fun take(open: () -> InputStream?): File {
        dir.mkdirs()
        val id = UUID.randomUUID().toString()
        val partial = File(dir, "$id.part")
        try {
            val input = open() ?: throw OriginalRefused(Refusal.UNREADABLE)
            val head = input.use { copy(it, partial) }
            val kept = File(dir, "$id.${photoExt(head)}")
            if (!partial.renameTo(kept)) throw OriginalRefused(Refusal.UNREADABLE)
            return kept
        } catch (e: OriginalRefused) {
            throw e
        } catch (e: Exception) {
            // An app that lends a photo can fail in any way: no access, no connection, a broken stream.
            throw OriginalRefused(Refusal.UNREADABLE, e)
        } finally {
            partial.delete()
        }
    }

    /** Answers the first bytes, which tell the format. */
    private fun copy(input: InputStream, dest: File): ByteArray {
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var head = ByteArray(0)
        var total = 0L
        dest.outputStream().use { out ->
            while (true) {
                val read = input.read(buffer)
                if (read < 0) return head
                total += read
                if (total > MAX_BYTES) throw OriginalRefused(Refusal.TOO_LARGE)
                if (freeBytes() - read < RESERVE_BYTES) throw OriginalRefused(Refusal.NO_SPACE)
                if (head.size < HEAD_BYTES) head += buffer.copyOf(minOf(read, HEAD_BYTES - head.size))
                try {
                    out.write(buffer, 0, read)
                } catch (e: IOException) {
                    throw OriginalRefused(Refusal.NO_SPACE, e)
                }
            }
        }
    }

    companion object {
        const val MAX_BYTES = 100_000_000L

        /** Free space kept back so a full phone does not break the rest of the app. */
        const val RESERVE_BYTES = 64L * 1024 * 1024
        private const val COPY_BUFFER_BYTES = 64 * 1024
        private const val HEAD_BYTES = 256
    }
}

/** The file extension for a photo that starts with [head]. The name and type another app gives can be wrong. */
internal fun photoExt(head: ByteArray): String {
    val text = head.toString(Charsets.ISO_8859_1)
    return when {
        text.startsWith("ÿØÿ") -> "jpg"
        text.startsWith("\u0089PNG\r\n\u001a\n") -> "png"
        text.startsWith("RIFF") && text.startsWith("WEBP", 8) -> "webp"
        text.startsWith("ftyp", 4) && isHeic(text) -> "heic"
        else -> "bin"
    }
}

/** The first box lists the formats: the main one, four bytes of version, then every other one. */
private fun isHeic(text: String): Boolean {
    val boxBytes = text.take(4).fold(0L) { size, c -> size * 256 + c.code }
    val box = text.take(minOf(boxBytes, text.length.toLong()).toInt())
    val brands = (listOf(box.drop(8).take(4)) + box.drop(16).chunked(4))
    return brands.any { it in HEIC_BRANDS } && brands.none { it in AVIF_BRANDS }
}

private val HEIC_BRANDS = setOf("heic", "heix", "heim", "heis", "hevc", "hevx", "hevm", "hevs")
private val AVIF_BRANDS = setOf("avif", "avis")
