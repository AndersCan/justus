package io.justus.app.video

import android.content.ContentResolver
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.MediaStore
import android.provider.OpenableColumns
import java.io.File
import java.io.FileNotFoundException

/** The video another app holds at [uri]. Asks that app, so not for the main thread. */
internal fun ContentResolver.outsideVideo(uri: Uri): OutsideVideo {
    val (name, bytes) = nameAndSize(uri)
    val storedOnline = isStoredOnline(uri.authority, uri.pathSegments)
    val lengthMs = { pickerLengthMs(uri) ?: if (uri.authority in ON_THIS_PHONE && !storedOnline) fileLengthMs(uri) else null }
    return OutsideVideo(name, bytes, storedOnline, lengthMs) { openInputStream(uri) }
}

/** The length the system picker names. Asked apart from the name: other apps refuse a column they do not know. */
private fun ContentResolver.pickerLengthMs(uri: Uri): Long? = try {
    query(uri, arrayOf(MediaStore.PickerMediaColumns.DURATION_MILLIS), null, null, null)?.use { c ->
        if (c.moveToFirst() && !c.isNull(0)) c.getLong(0).takeIf { it > 0 } else null
    }
} catch (e: Exception) {
    null
}

/** The length read from the file itself, or null when it is not a plain file that can be read out of order. */
private fun ContentResolver.fileLengthMs(uri: Uri): Long? = try {
    openFileDescriptor(uri, "r")?.use { file ->
        if (file.statSize > 0) lengthMsOf { it.setDataSource(file.fileDescriptor) } else null
    }
} catch (e: Exception) {
    null
}

/** The length of a file this app already has, or null when it cannot be read. */
internal fun lengthMsOf(file: File): Long? = try {
    lengthMsOf { it.setDataSource(file.absolutePath) }
} catch (e: Exception) {
    null
}

private fun lengthMsOf(open: (MediaMetadataRetriever) -> Unit): Long? {
    val retriever = MediaMetadataRetriever()
    try {
        open(retriever)
        return retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
    } finally {
        retriever.release()
    }
}

/** Keepers of files on the phone. Any other app may have to download the whole video to open it. */
private val ON_THIS_PHONE = setOf(
    MediaStore.AUTHORITY,
    "com.android.providers.media.documents",
    "com.android.externalstorage.documents",
)

private fun ContentResolver.nameAndSize(uri: Uri): Pair<String?, Long?> = try {
    query(uri, PROJECTION, null, null, null)?.use { c ->
        if (!c.moveToFirst()) return@use null
        val nameCol = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
        val sizeCol = c.getColumnIndex(OpenableColumns.SIZE)
        val name = if (nameCol >= 0) c.getString(nameCol) else null
        val size = if (sizeCol >= 0 && !c.isNull(sizeCol)) c.getLong(sizeCol).takeIf { it > 0 } else null
        name to size
    } ?: (null to null)
} catch (e: Exception) {
    null to null
}

private val PROJECTION = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)

/** Why a video could not be copied out of the app that keeps it. */
internal fun copyFailure(cause: Exception, storedOnline: Boolean): VideoFailure {
    val isKnown = cause is VideoFailure && cause.error != VideoError.UNREADABLE
    return when {
        cause is VideoFailure && (isKnown || !storedOnline) -> cause
        cause is SecurityException -> VideoFailure(VideoError.NO_ACCESS, "open", cause)
        storedOnline -> VideoFailure(VideoError.NOT_DOWNLOADED, "open", cause)
        cause is FileNotFoundException -> VideoFailure(VideoError.NO_ACCESS, "open", cause)
        else -> VideoFailure(VideoError.UNREADABLE, cause.javaClass.simpleName, cause)
    }
}

/**
 * Whether the system picker takes this video from an online library, such as Google Photos. Its
 * addresses look like `content://media/picker/0/<library>/media/7`; files on the phone name the
 * picker itself as the library.
 */
internal fun isStoredOnline(authority: String?, path: List<String>): Boolean {
    val isPicker = authority == "media" && path.firstOrNull()?.startsWith("picker") == true
    val library = path.getOrNull(2)
    return isPicker && library != null && library != "com.android.providers.media.photopicker"
}
