package io.justus.app.video

import io.justus.app.SharedIn
import org.json.JSONException
import org.json.JSONObject
import java.io.File
import java.io.IOException

/** A video in the inbox. With an [error] its file is empty: it was refused when it was shared. */
internal class SharedVideo(val file: File, val name: String?, val error: VideoError?)

/** The videos of these batches that were not taken yet. The ids come from the page, so they are checked. */
internal fun sharedVideos(inbox: File, ids: List<String>): List<SharedVideo> =
    ids.filter { BATCH_ID.matches(it) }.flatMap { videosOf(File(inbox, it)) }

private fun videosOf(batch: File): List<SharedVideo> = try {
    val items = JSONObject(File(batch, SharedIn.MANIFEST).readText()).getJSONArray("items")
    (0 until items.length()).map { items.getJSONObject(it) }.mapNotNull { item ->
        val file = File(batch, File(item.getString("file")).name)
        val isWaiting = file.extension == SharedIn.VIDEO_EXT && file.isFile
        if (isWaiting) SharedVideo(file, item.textOrNull("name"), errorOf(item.textOrNull("error"))) else null
    }
} catch (e: IOException) {
    emptyList()
} catch (e: JSONException) {
    emptyList()
}

private fun JSONObject.textOrNull(key: String): String? = if (has(key)) getString(key) else null

private fun errorOf(code: String?): VideoError? = VideoError.entries.find { it.code == code }

private val BATCH_ID = Regex("[a-z0-9-]{1,64}")
