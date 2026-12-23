package io.justus.app

import java.io.File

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

    /** Mirrors `MAX_PICK` in packages/core/src/media/events.ts. */
    const val MAX_ITEMS = 50

    /** Mirrors `MAX_UPLOAD_BYTES` in apps/backend/src/upload-route.ts. */
    const val MAX_BYTES = 50L * 1024 * 1024

    data class Source(val uri: String, val mime: String?, val displayName: String?)

    /** Video allowance for one batch. Null in [stage] means videos are dropped. */
    data class VideoShareLimits(val maxItems: Int, val maxBytes: Long)

    data class Item(
        val file: String,
        val name: String?,
        val display: String?,
        val thumb: String?,
        val takenAt: String?,
    )

    data class Staged(val id: String, val items: Int, val dropped: Int)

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

    /** Mirrors the video rows of `SHARED_IN_EXTS`. */
    fun extForVideoMime(mime: String?): String? =
        when (mime?.lowercase()) {
            "video/mp4" -> "mp4"
            "video/quicktime" -> "mov"
            "video/webm" -> "webm"
            "video/3gpp" -> "3gp"
            "video/x-matroska" -> "mkv"
            else -> null
        }

    /** Drops `/`, `\` and control characters, cuts to 255. Null when nothing is left. */
    fun cleanName(raw: String?): String? {
        val kept = raw?.filter { it != '/' && it != '\\' && !it.isISOControl() }?.take(255)
        return kept?.takeIf { it.isNotEmpty() }
    }

    /** Compact JSON in the fixture's key order (packages/core/fixtures/shared-in-batch.v1.json). */
    fun manifestJson(id: String, receivedAt: String, items: List<Item>, skipped: Int = 0): String {
        val entries = items.joinToString(",") { item ->
            val fields = buildList {
                add("\"file\":${quote(item.file)}")
                item.name?.let { add("\"name\":${quote(it)}") }
                item.display?.let { add("\"display\":${quote(it)}") }
                item.thumb?.let { add("\"thumb\":${quote(it)}") }
                item.takenAt?.let { add("\"takenAt\":${quote(it)}") }
            }
            "{${fields.joinToString(",")}}"
        }
        val left = if (skipped > 0) ",\"skipped\":$skipped" else ""
        return "{\"version\":1,\"id\":${quote(id)},\"receivedAt\":${quote(receivedAt)},\"items\":[$entries]$left}"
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
     * could not (it may leave a partial file). `copy` gets the byte cap for
     * that source and must stop once it passes it. Videos (only with `video`
     * set) get no copies. Returns null, leaving nothing behind, when no source
     * was usable.
     */
    fun stage(
        batchRoot: File,
        id: String,
        receivedAt: String,
        sources: List<Source>,
        copy: (Source, File, Long) -> Long?,
        makeCopies: (File, File) -> SharedCopies.Copies?,
        video: VideoShareLimits? = null,
    ): Staged? {
        val tmp = File(batchRoot, ".tmp-$id")
        tmp.deleteRecursively()
        if (!tmp.mkdirs()) return null
        val items = mutableListOf<Item>()
        var videos = 0
        for (source in sources.take(MAX_ITEMS)) {
            val isVideo = source.mime?.lowercase()?.startsWith("video/") == true
            val ext: String
            val cap: Long
            if (isVideo) {
                if (video == null || videos >= video.maxItems) continue
                ext = extForVideoMime(source.mime) ?: continue
                cap = video.maxBytes
            } else {
                ext = extForMime(source.mime) ?: continue
                cap = MAX_BYTES
            }
            val dest = File(tmp, "${items.size}.$ext")
            val size = copy(source, dest, cap)
            if (size == null || size > cap) {
                dest.delete()
                continue
            }
            if (isVideo) videos++
            val copies = if (isVideo) null else makeCopies(dest, tmp)
            if (!isVideo && copies == null) {
                // No shareable copy: the original is not shared either.
                dest.delete()
                continue
            }
            items.add(
                Item(
                    file = dest.name,
                    name = cleanName(source.displayName),
                    display = copies?.display?.name,
                    thumb = copies?.thumb?.name,
                    takenAt = copies?.takenAt,
                ),
            )
        }
        if (items.isEmpty()) {
            tmp.deleteRecursively()
            return null
        }
        File(tmp, MANIFEST).writeText(manifestJson(id, receivedAt, items, sources.size - items.size))
        if (!tmp.renameTo(File(batchRoot, id))) {
            tmp.deleteRecursively()
            return null
        }
        return Staged(id, items.size, sources.size - items.size)
    }
}
