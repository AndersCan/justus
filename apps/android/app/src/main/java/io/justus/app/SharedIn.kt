package io.justus.app

import io.justus.app.video.VideoError
import java.io.File
import java.io.IOException

/**
 * Photos another app shares to Justus wait in `<worklet cache>/shared-in/<id>/`
 * until a person adds them to an album. The layout and the manifest are the
 * contract in packages/core/src/share/inbox.ts; the backend reads them.
 * Plain Kotlin, so JVM tests can call it.
 */
object SharedIn {
    /** Mirrors `SHARED_IN_DIR`. */
    const val DIR = "shared-in"
    const val MANIFEST = "batch.json"
    private const val TMP_PREFIX = ".tmp-"

    /** Photos and videos together. Mirrors `MAX_PICK` in packages/core/src/media/events.ts. */
    const val MAX_ITEMS = 200

    /** Of a photo. Mirrors `MAX_UPLOAD_BYTES` in apps/backend/src/upload-route.ts. */
    const val MAX_BYTES = 50L * 1024 * 1024

    data class Source(val uri: String, val mime: String?, val displayName: String?)

    /** Mirrors `SHARED_IN_VIDEO_EXT`. The format is read from the file, not from what the sender says. */
    const val VIDEO_EXT = "video"

    data class Item(
        val file: String,
        val name: String?,
        val display: String?,
        val thumb: String?,
        val takenAt: String?,
        val error: String? = null,
    )

    data class Staged(val id: String, val items: Int, val dropped: Int)

    data class NotAdded(val photos: Int, val videos: Int)

    fun isVideo(source: Source): Boolean = source.mime?.lowercase()?.startsWith("video/") == true

    /** What a share of [shared] files that left nothing in the inbox is counted as. A file that is not in [sources] was never opened, and counts as a photo. */
    fun notAdded(shared: Int, sources: List<Source>): NotAdded {
        val videos = sources.count(::isVideo)
        return NotAdded(photos = shared - videos, videos = videos)
    }

    /** Only content:// from another app. Never file://, and never Justus's own
     * provider, so a sender cannot make Justus copy its private files. */
    fun acceptedSource(scheme: String?, authority: String?, ownAuthority: String): Boolean =
        scheme == "content" && authority != null && authority.substringAfterLast('@') != ownAuthority

    /** UTC ISO with milliseconds, always, so batches sort as text. */
    fun receivedAt(now: java.time.Instant): String =
        java.time.format.DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'")
            .withZone(java.time.ZoneOffset.UTC)
            .format(now)

    /** Mirrors `SHARED_IN_EXTS`. */
    fun extForMime(mime: String?): String? =
        when (mime?.lowercase()) {
            "image/jpeg", "image/jpg" -> "jpeg"
            "image/png" -> "png"
            "image/gif" -> "gif"
            "image/webp" -> "webp"
            "image/heic", "image/heif" -> "heic"
            else -> null
        }

    /** Drops `/`, `\` and control characters, cuts to 255. Null when nothing is left. */
    fun cleanName(raw: String?): String? {
        val kept = raw?.filter { it != '/' && it != '\\' && !it.isISOControl() }?.take(255)
        return kept?.takeIf { it.isNotEmpty() }
    }

    /**
     * Compact JSON in the fixture's key order (packages/core/fixtures/shared-in-batch.v1.json).
     * [skipped] counts the photos that could not be prepared, [leftOut] the files past [MAX_ITEMS]:
     * the person reads a different line for each.
     */
    fun manifestJson(id: String, receivedAt: String, items: List<Item>, skipped: Int = 0, leftOut: Int = 0): String {
        val entries = items.joinToString(",") { item ->
            val fields = buildList {
                add("\"file\":${quote(item.file)}")
                item.name?.let { add("\"name\":${quote(it)}") }
                item.display?.let { add("\"display\":${quote(it)}") }
                item.thumb?.let { add("\"thumb\":${quote(it)}") }
                item.takenAt?.let { add("\"takenAt\":${quote(it)}") }
                item.error?.let { add("\"error\":${quote(it)}") }
            }
            "{${fields.joinToString(",")}}"
        }
        val left = if (skipped > 0) ",\"skipped\":$skipped" else ""
        val rest = if (leftOut > 0) ",\"leftOut\":$leftOut" else ""
        return "{\"version\":1,\"id\":${quote(id)},\"receivedAt\":${quote(receivedAt)},\"items\":[$entries]$left$rest}"
    }

    private fun quote(s: String): String {
        val out = StringBuilder("\"")
        for (c in s) {
            when {
                c == '"' -> out.append("\\\"")
                c == '\\' -> out.append("\\\\")
                c < ' ' -> out.append("\\u%04x".format(c.code))
                else -> out.append(c)
            }
        }
        return out.append('"').toString()
    }

    /**
     * Writes one batch into `batchRoot/<id>/`: everything in `.tmp-<id>`, the
     * manifest last, then a rename, so a reader never sees half a batch.
     * `copy` writes a source to the file and returns its size, or null when it
     * could not (it may leave a partial file), and must stop once it passes
     * [MAX_BYTES]. Videos go through [copyVideo] and get no copies; one it
     * refuses stays in the batch as an empty file with its error, so the person
     * reads why. Returns null, leaving nothing behind, when no source was usable
     * or the batch could not be written.
     */
    fun stage(
        batchRoot: File,
        id: String,
        receivedAt: String,
        sources: List<Source>,
        copy: (Source, File) -> Long?,
        makeCopies: (File, File) -> SharedCopies.Copies?,
        copyVideo: (Source, File) -> VideoError?,
    ): Staged? {
        val tmp = File(batchRoot, "$TMP_PREFIX$id")
        tmp.deleteRecursively()
        if (!tmp.mkdirs()) return null
        val items = try {
            writeBatch(tmp, id, receivedAt, sources, copy, makeCopies, copyVideo)
        } catch (e: IOException) {
            0
        }
        if (items == 0 || !tmp.renameTo(File(batchRoot, id))) {
            tmp.deleteRecursively()
            return null
        }
        return Staged(id, items, sources.size - items)
    }

    /** Removes what a copy left that never ended because the app was killed. Never call it while [stage] runs. */
    fun removeUnfinished(batchRoot: File) {
        batchRoot.listFiles { f -> f.name.startsWith(TMP_PREFIX) }?.forEach { it.deleteRecursively() }
    }

    /** Answers how many items the batch in [tmp] holds. */
    private fun writeBatch(
        tmp: File,
        id: String,
        receivedAt: String,
        sources: List<Source>,
        copy: (Source, File) -> Long?,
        makeCopies: (File, File) -> SharedCopies.Copies?,
        copyVideo: (Source, File) -> VideoError?,
    ): Int {
        val items = mutableListOf<Item>()
        val taken = sources.take(MAX_ITEMS)
        for (source in taken) {
            if (isVideo(source)) {
                val dest = File(tmp, "${items.size}.$VIDEO_EXT")
                val error = copyVideo(source, dest)
                if (error != null) dest.writeBytes(ByteArray(0))
                items.add(Item(dest.name, cleanName(source.displayName), null, null, null, error?.code))
                continue
            }
            val ext = extForMime(source.mime) ?: continue
            val dest = File(tmp, "${items.size}.$ext")
            val size = copy(source, dest)
            if (size == null || size > MAX_BYTES) {
                dest.delete()
                continue
            }
            val copies = makeCopies(dest, tmp)
            if (copies == null) {
                // No shareable copy: the original is not shared either.
                dest.delete()
                continue
            }
            items.add(
                Item(
                    file = dest.name,
                    name = cleanName(source.displayName),
                    display = copies.display.name,
                    thumb = copies.thumb.name,
                    takenAt = copies.takenAt,
                ),
            )
        }
        if (items.isNotEmpty()) {
            File(tmp, MANIFEST).writeText(
                manifestJson(id, receivedAt, items, skipped = taken.size - items.size, leftOut = sources.size - taken.size),
            )
        }
        return items.size
    }
}
