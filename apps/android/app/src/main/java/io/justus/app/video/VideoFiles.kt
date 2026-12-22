package io.justus.app.video

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID

/** One picked or shared video, in its own directory under the staging root. */
class Staged(val id: String, val dir: File) {
    val source: File get() = File(dir, SOURCE_NAME)
    val output: File get() = File(dir, OUTPUT_NAME)
    val poster: File get() = File(dir, POSTER_NAME)

    /** Drops the shrunk video and its poster. The source stays, so the job can run again. */
    fun removeOutput() {
        output.delete()
        poster.delete()
    }

    companion object {
        const val SOURCE_NAME = "source"
        const val OUTPUT_NAME = "video.mp4"
        const val POSTER_NAME = "poster.jpg"
    }
}

/** Result of [VideoFiles.copyIn]. Too big is a result, not an error: the caller decides what to say. */
sealed interface CopyResult {
    data class Copied(val bytes: Long, val sha256: String) : CopyResult
    object TooBig : CopyResult
}

/**
 * Staging for picked videos, under app storage (not the system temp folder, not
 * backups). Ids are UUIDs made here, so an id from the page can never name a path.
 */
class VideoFiles(private val root: File) {

    /** Removes leftovers from an earlier run. Called once at start. */
    fun clear() {
        root.deleteRecursively()
    }

    /** A new, empty directory for one video. */
    fun create(): Staged {
        val dir = File(root, UUID.randomUUID().toString())
        if (!dir.mkdirs()) throw VideoFailure(VideoError.FAILED, "mkdirs")
        return Staged(dir.name, dir)
    }

    /** The staged video with this id, or null. Anything that is not a UUID made here is null. */
    fun find(id: String): Staged? {
        if (!ID_PATTERN.matches(id)) return null
        val dir = File(root, id)
        return if (dir.isDirectory) Staged(id, dir) else null
    }

    /** Removes every file of the id. Safe to call twice, and for an unknown id. */
    fun release(id: String) {
        find(id)?.dir?.deleteRecursively()
    }

    /** Fails with no-space unless [bytes] plus the reserve fit in the free space of [dir]. */
    fun requireSpace(dir: File, bytes: Long) {
        if (dir.usableSpace < bytes + RESERVE_BYTES) throw VideoFailure(VideoError.NO_SPACE, "space")
    }

    /**
     * Streams [input] into [dest] and hashes it as it goes. Checks [stop] before
     * each chunk; when asked to stop, or when too big, or on any failure, [dest] is
     * deleted so no partial file is left behind.
     */
    fun copyIn(input: InputStream, dest: File, maxBytes: Long?, stop: () -> Boolean): CopyResult {
        val copied = try {
            writeAll(input, dest, maxBytes, stop)
        } catch (failure: VideoFailure) {
            dest.delete()
            throw failure
        }
        if (copied == null) {
            dest.delete()
            return CopyResult.TooBig
        }
        return copied
    }

    /** Null when the input grew past [maxBytes]. Throws, and the caller deletes [dest]. */
    private fun writeAll(input: InputStream, dest: File, maxBytes: Long?, stop: () -> Boolean): CopyResult.Copied? {
        val digest = MessageDigest.getInstance(SHA_256)
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var total = 0L
        dest.outputStream().use { out ->
            while (true) {
                if (stop()) throw VideoFailure(VideoError.CANCELLED, "copy")
                val read = readChunk(input, buffer)
                if (read < 0) break
                total += read
                if (maxBytes != null && total > maxBytes) return null
                writeChunk(out, buffer, read, dest.parentFile)
                digest.update(buffer, 0, read)
            }
        }
        return CopyResult.Copied(total, hex(digest.digest()))
    }

    private fun readChunk(input: InputStream, buffer: ByteArray): Int =
        try {
            input.read(buffer)
        } catch (e: IOException) {
            // The picked file could not be read, not the staging disk.
            throw VideoFailure(VideoError.UNREADABLE, "read", e)
        }

    private fun writeChunk(out: java.io.OutputStream, buffer: ByteArray, length: Int, dir: File?) {
        if (dir != null && dir.usableSpace < RESERVE_BYTES) throw VideoFailure(VideoError.NO_SPACE, "reserve")
        try {
            out.write(buffer, 0, length)
        } catch (e: IOException) {
            val full = e.message?.contains(ENOSPC_TEXT, ignoreCase = true) == true
            throw VideoFailure(if (full) VideoError.NO_SPACE else VideoError.FAILED, "write", e)
        }
    }

    private fun hex(bytes: ByteArray): String = bytes.joinToString("") { "%02x".format(it.toInt() and 0xff) }

    companion object {
        /** Free space kept back so a full disk does not break the rest of the app. */
        const val RESERVE_BYTES = 100L * 1024 * 1024
        const val COPY_BUFFER_BYTES = 64 * 1024
        private const val SHA_256 = "SHA-256"
        private const val ENOSPC_TEXT = "No space left"
        private val ID_PATTERN = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    }
}
