package io.justus.app.photo

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID

internal enum class Refusal { TOO_LARGE, NO_SPACE, UNREADABLE }

internal class OriginalRefused(val refusal: Refusal, cause: Throwable? = null) : Exception(refusal.name, cause)

/** Keeps picked photos byte for byte in [dir], for an album that shares originals. Plain Kotlin, so JVM tests can call it. */
internal class Originals(private val dir: File, private val freeBytes: () -> Long = dir::getUsableSpace) {

    /**
     * Copies one photo into its own file. Its name says nothing of the format: the backend tells that from the bytes.
     * Throws [OriginalRefused], leaving no file behind.
     */
    fun take(open: () -> InputStream?): File {
        dir.mkdirs()
        val id = UUID.randomUUID().toString()
        val partial = File(dir, "$id.part")
        try {
            val input = open() ?: throw OriginalRefused(Refusal.UNREADABLE)
            input.use { copy(it, partial) }
            val kept = File(dir, "$id.bin")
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

    private fun copy(input: InputStream, dest: File) {
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var total = 0L
        dest.outputStream().use { out ->
            while (true) {
                val read = input.read(buffer)
                if (read < 0) return
                total += read
                if (total > MAX_BYTES) throw OriginalRefused(Refusal.TOO_LARGE)
                if (freeBytes() - read < RESERVE_BYTES) throw OriginalRefused(Refusal.NO_SPACE)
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
    }
}
