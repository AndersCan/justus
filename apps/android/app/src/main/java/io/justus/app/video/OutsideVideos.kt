package io.justus.app.video

import android.content.ContentResolver
import android.net.Uri
import android.provider.OpenableColumns

/** The video another app holds at [uri]. Asks that app, so not for the main thread. */
internal fun ContentResolver.outsideVideo(uri: Uri): OutsideVideo {
    val (name, bytes) = nameAndSize(uri)
    return OutsideVideo(name, bytes) { openInputStream(uri) }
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
