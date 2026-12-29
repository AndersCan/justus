package io.justus.app

import java.io.File

private val sharedOutBatch = Regex("[a-z0-9-]{1,64}")
private val sharedOutName = Regex("justus-[a-z0-9-]+\\.[a-z0-9]+")
private const val SHARED_OUT_MAX_FILES = 200
private val imageExtensions = setOf("jpg", "jpeg", "png", "gif", "webp", "heic", "avif", "dng")

/** The files of one share, in the order given, or null when the batch or a name is not one the worklet
 * gives, the list is empty or longer than 200, or a file is not there. Mirrors `SHARED_OUT_DIR` in
 * packages/core/src/share/events.ts. */
fun sharedOut(cache: File, batch: String, names: List<String>): List<File>? {
    if (!sharedOutBatch.matches(batch)) return null
    if (names.isEmpty() || names.size > SHARED_OUT_MAX_FILES) return null
    val folder = File(File(cache, "shared-out"), batch)
    return names.map { name ->
        if (!sharedOutName.matches(name)) return null
        File(folder, name).takeIf { it.isFile } ?: return null
    }
}

// Line comments: Kotlin reads the slash and star of "any image" as the start of another comment.
// The one MIME type for every file in a share: jpeg when all are jpeg, any image when all are images,
// video/mp4 when all are mp4, and any type otherwise.
fun sharedOutType(names: List<String>): String {
    val extensions = names.map { it.substringAfterLast('.') }
    return when {
        extensions.isNotEmpty() && extensions.all { it == "jpg" || it == "jpeg" } -> "image/jpeg"
        extensions.isNotEmpty() && extensions.all { it in imageExtensions } -> "image/*"
        extensions.isNotEmpty() && extensions.all { it == "mp4" } -> "video/mp4"
        else -> "*/*"
    }
}
