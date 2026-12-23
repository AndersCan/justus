package io.justus.app.video

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID

/** One picked or shared video, in its own directory under the staging root. */
class Staged(val id: String, val dir: File) {
    val source: File get() = File(dir, SOURCE_NAME)

    /** Holds the path a shared video was taken from. */
    internal val origin: File get() = File(dir, ORIGIN_NAME)

    companion object {
        const val SOURCE_NAME = "source"
        private const val ORIGIN_NAME = "origin"
    }
}

/**
 * A video another app holds, picked or shared. [name], [bytes] and [lengthMs] are what that app
 * says; each may be missing. Asking for the length may read the start of the file.
 */
class OutsideVideo(
    val name: String?,
    val bytes: Long?,
    val isStoredOnline: Boolean = false,
    val lengthMs: () -> Long? = { null },
    val open: () -> InputStream?,
)

data class Copied(val bytes: Long, val sha256: String)

/**
 * Staging for picked videos, under app storage (not the system temp folder, not
 * backups). Ids are UUIDs made here, so an id from the page can never name a path.
 */
class VideoFiles(private val root: File) {

    /**
     * Removes what an earlier run or page left. A shared video goes back to its
     * batch when that still waits. Answers whether any did.
     */
    fun clear(): Boolean {
        val returned = root.listFiles().orEmpty().count { returnToBatch(Staged(it.name, it)) }
        root.deleteRecursively()
        return returned > 0
    }

    /** Like [release], for a video the page never heard of: a shared one goes back to its batch. */
    fun giveBack(id: String) {
        find(id)?.let { returnToBatch(it) }
        release(id)
    }

    private fun returnToBatch(staged: Staged): Boolean {
        if (!staged.origin.isFile || !staged.source.isFile) return false
        val waiting = File(staged.origin.readText())
        // The batch is gone once the page has its videos, or when the person said no.
        return waiting.parentFile?.isDirectory == true && staged.source.renameTo(waiting)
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
     * Fails with too-long when [lengthMs] is clearly over [maxLengthMs]. Another app may round the
     * length it names, so a video close to the limit passes, and the page decides about it.
     */
    fun requireLength(lengthMs: Long?, maxLengthMs: Long) {
        if (lengthMs != null && lengthMs - ROUNDING_MS > maxLengthMs) throw VideoFailure(VideoError.TOO_LONG, "length")
    }

    /**
     * Copies [video] to [dest]. Picked and shared videos both come in here, so
     * both meet the same rule: any size, as long as it fits. A video over
     * [maxLengthMs] is refused first: the copy can take minutes, and a full
     * disk must not hide that the video is too long.
     */
    fun copyFrom(video: OutsideVideo, dest: File, stop: () -> Boolean, maxLengthMs: Long = Long.MAX_VALUE): Copied {
        requireLength(video.lengthMs(), maxLengthMs)
        video.bytes?.let { requireSpace(dest.absoluteFile.parentFile!!, it) }
        return try {
            val input = video.open() ?: throw VideoFailure(VideoError.UNREADABLE, "open")
            input.use { copyIn(it, dest, stop) }
        } catch (e: Exception) {
            throw copyFailure(e, video.isStoredOnline)
        }
    }

    /**
     * Streams [input] into [dest] and hashes it as it goes. Checks [stop] before
     * each chunk; when asked to stop, or on any failure, [dest] is
     * deleted so no partial file is left behind.
     */
    fun copyIn(input: InputStream, dest: File, stop: () -> Boolean): Copied =
        try {
            writeAll(input, dest, stop)
        } catch (failure: VideoFailure) {
            dest.delete()
            throw failure
        }

    /** Throws, and the caller deletes [dest]. */
    private fun writeAll(input: InputStream, dest: File, stop: () -> Boolean): Copied {
        val digest = MessageDigest.getInstance(SHA_256)
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        var total = 0L
        dest.outputStream().use { out ->
            while (true) {
                if (stop()) throw VideoFailure(VideoError.CANCELLED, "copy")
                val read = readChunk(input, buffer)
                if (read < 0) break
                total += read
                writeChunk(out, buffer, read, dest.parentFile)
                digest.update(buffer, 0, read)
            }
        }
        return Copied(total, hex(digest.digest()))
    }

    /**
     * Moves the shared [file] out of its batch into [staged] and answers its
     * sha256. A second copy would take the space twice. Where it came from is
     * written first, so [clear] can return it if the app is killed.
     */
    fun moveIn(file: File, staged: Staged): String {
        val dest = staged.source
        staged.origin.writeText(file.absolutePath)
        if (!file.renameTo(dest)) throw VideoFailure(VideoError.UNREADABLE, "move")
        val digest = MessageDigest.getInstance(SHA_256)
        val buffer = ByteArray(COPY_BUFFER_BYTES)
        dest.inputStream().use { input ->
            while (true) {
                val read = readChunk(input, buffer)
                if (read < 0) break
                digest.update(buffer, 0, read)
            }
        }
        return hex(digest.digest())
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
        private const val ROUNDING_MS = 1000L
        const val COPY_BUFFER_BYTES = 64 * 1024
        private const val SHA_256 = "SHA-256"
        private const val ENOSPC_TEXT = "No space left"
        private val ID_PATTERN = Regex("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")
    }
}
