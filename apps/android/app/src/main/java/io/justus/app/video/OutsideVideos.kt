package io.justus.app.video

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns
import java.io.FileNotFoundException

/** The video another app holds at [uri]. Asks that app, so not for the main thread. */
internal fun ContentResolver.outsideVideo(uri: Uri): OutsideVideo {
    val (name, bytes) = nameAndSize(uri)
    val storedOnline = isStoredOnline(uri.authority, uri.pathSegments)
    return OutsideVideo(name, bytes, storedOnline) { openInputStream(uri) }
}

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
