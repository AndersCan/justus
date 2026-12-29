package io.justus.app

import android.content.ContentResolver
import android.content.ContentValues
import android.net.Uri
import android.os.Environment
import android.provider.MediaStore
import io.justus.app.photo.Originals
import java.io.File
import java.io.IOException
import java.io.OutputStream

/** Mirrors the code in packages/core/src/share/events.ts. */
const val SAVE_NO_SPACE = "SAVE_NO_SPACE"

internal class SaveNoSpace(cause: Throwable? = null) : Exception("Not enough free space", cause)

/** The folders are `Environment.DIRECTORY_*`, written out because JVM tests have no values for those. */
internal enum class SavePlace(val folder: String) {
    PICTURES("Pictures/Justus"),
    MOVIES("Movies/Justus"),
    DOWNLOADS("Download/Justus"),
}

internal data class SaveKind(val place: SavePlace, val mimeType: String)

/** Told from the ending the worklet gave the file, which follows its bytes. */
internal fun saveKind(name: String): SaveKind = when (name.substringAfterLast('.')) {
    "jpg", "jpeg" -> SaveKind(SavePlace.PICTURES, "image/jpeg")
    "png" -> SaveKind(SavePlace.PICTURES, "image/png")
    "gif" -> SaveKind(SavePlace.PICTURES, "image/gif")
    "webp" -> SaveKind(SavePlace.PICTURES, "image/webp")
    "heic" -> SaveKind(SavePlace.PICTURES, "image/heic")
    "avif" -> SaveKind(SavePlace.PICTURES, "image/avif")
    "dng" -> SaveKind(SavePlace.PICTURES, "image/x-adobe-dng")
    "mp4" -> SaveKind(SavePlace.MOVIES, "video/mp4")
    else -> SaveKind(SavePlace.DOWNLOADS, "application/octet-stream")
}

/** The part of the phone's shared storage a save needs. A [Row] is one file in it. */
internal interface SaveStore<Row> {
    /** Makes an empty file that no other app sees yet. Throws [IllegalArgumentException] when its type may not go there. */
    fun insert(name: String, kind: SaveKind): Row

    fun open(row: Row): OutputStream

    /** Shows the file to the person and to other apps. */
    fun publish(row: Row)

    fun delete(row: Row)
}

/** Copies files byte for byte into the phone's shared storage. */
internal class SaveOut<Row>(private val store: SaveStore<Row>, private val freeBytes: () -> Long) {

    /**
     * Not for the main thread. All files or none: when one fails, every row made here is deleted and the
     * cause is thrown, [SaveNoSpace] when the phone is full.
     */
    fun save(files: List<File>): Int {
        if (freeBytes() < files.sumOf { it.length() } + Originals.RESERVE_BYTES) throw SaveNoSpace()
        val rows = mutableListOf<Row>()
        try {
            for (file in files) {
                val row = insert(file.name)
                rows += row
                store.open(row).use { out -> file.inputStream().use { it.copyTo(out, COPY_BUFFER_BYTES) } }
            }
            rows.forEach { store.publish(it) }
        } catch (e: Exception) {
            for (row in rows) runCatching { store.delete(row) }
            throw if (isPhoneFull(e)) SaveNoSpace(e) else e
        }
        return files.size
    }

    private fun insert(name: String): Row {
        val kind = saveKind(name)
        return try {
            store.insert(name, kind)
        } catch (e: IllegalArgumentException) {
            if (kind.place == SavePlace.DOWNLOADS) throw e
            store.insert(name, kind.copy(place = SavePlace.DOWNLOADS))
        }
    }

    private companion object {
        const val COPY_BUFFER_BYTES = 64 * 1024
        const val ENOSPC_TEXT = "No space left"

        fun isPhoneFull(error: Throwable): Boolean =
            generateSequence(error) { it.cause }.take(20).any { it.message?.contains(ENOSPC_TEXT) == true }
    }
}

/**
 * [SaveStore] in MediaStore. An app needs no permission for files it adds itself, and MediaStore keeps their
 * bytes, the place a photo was taken included: it hides that only from other apps that read the file.
 *
 * When Justus is killed halfway, the rows stay pending: no other app sees them, and Android deletes them itself
 * once they expire, about a week later. So Justus does not look for them.
 */
internal class MediaSaveStore(private val resolver: ContentResolver) : SaveStore<Uri> {
    override fun insert(name: String, kind: SaveKind): Uri {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            put(MediaStore.MediaColumns.MIME_TYPE, kind.mimeType)
            put(MediaStore.MediaColumns.RELATIVE_PATH, kind.place.folder)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val volume = MediaStore.VOLUME_EXTERNAL_PRIMARY
        val collection = when (kind.place) {
            SavePlace.PICTURES -> MediaStore.Images.Media.getContentUri(volume)
            SavePlace.MOVIES -> MediaStore.Video.Media.getContentUri(volume)
            SavePlace.DOWNLOADS -> MediaStore.Downloads.getContentUri(volume)
        }
        return resolver.insert(collection, values) ?: throw IOException("Android made no file")
    }

    override fun open(row: Uri): OutputStream =
        resolver.openOutputStream(row) ?: throw IOException("Android did not open the file")

    override fun publish(row: Uri) {
        val shown = ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }
        if (resolver.update(row, shown, null, null) != 1) throw IOException("Android did not show the file")
    }

    override fun delete(row: Uri) {
        resolver.delete(row, null, null)
    }

    companion object {
        /** Free space where MediaStore keeps its files. */
        fun freeBytes(): Long = Environment.getExternalStorageDirectory().usableSpace
    }
}
