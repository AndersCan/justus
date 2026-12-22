package io.justus.app.video

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer

/**
 * Facts read from an MP4 or MOV box tree without decoding. Bounded: it never reads
 * `mdat`, never reads a box body over [MAX_BODY_BYTES], and every step moves forward
 * by at least one header, so a bad size cannot loop.
 */
object Mp4Facts {
    /** Largest box body this reader will load. The boxes it reads are small. */
    const val MAX_BODY_BYTES = 16L * 1024 * 1024

    /**
     * True when a video or sound track is trimmed or cut: more than one media edit,
     * a media start more than 0.1 s in, or a presentation shorter than the media by
     * more than 0.1 s. Null when the file is not MP4/MOV or is malformed.
     */
    fun hasTrimEdit(file: File): Boolean? = withReader(file) { r ->
        val moov = topLevel(r, "moov") ?: return@withReader null
        val movieTs = movieTimescale(r, moov) ?: return@withReader null
        val traks = r.children(moov)?.filter { it.type == "trak" } ?: return@withReader null
        traks.fold<Box, Boolean?>(false) { acc, trak ->
            val trim = trackTrim(r, trak, movieTs) ?: return@withReader null
            acc == true || trim
        }
    }

    /** True when `moov` comes before `mdat`, false when after, null when there is no `moov`. */
    fun moovFirst(file: File): Boolean? = withReader(file) { r ->
        val top = r.boxes(0, r.length) ?: return@withReader null
        val moovAt = top.indexOfFirst { it.type == "moov" }
        val mdatAt = top.indexOfFirst { it.type == "mdat" }
        when {
            moovAt < 0 -> null
            mdatAt < 0 -> true
            else -> moovAt < mdatAt
        }
    }

    private fun topLevel(r: Reader, type: String): Box? {
        val top = r.boxes(0, r.length) ?: return null
        return top.firstOrNull { it.type == type }
    }

    private fun movieTimescale(r: Reader, moov: Box): Long? {
        val mvhd = r.child(moov, "mvhd") ?: return null
        val body = r.body(mvhd, 24) ?: return null
        val version = body[0].toInt()
        val at = if (version == 1) 20 else 12
        return ByteBuffer.wrap(body).getInt(at).toLong() and UINT_MASK
    }

    /** One track's verdict. A track that is neither video nor sound never counts as trimmed. */
    private fun trackTrim(r: Reader, trak: Box, movieTs: Long): Boolean? {
        val mdia = r.child(trak, "mdia") ?: return null
        val handler = r.child(mdia, "hdlr")?.let { r.body(it, 12) } ?: return null
        val kind = String(handler, 8, 4, Charsets.ISO_8859_1)
        if (kind != "vide" && kind != "soun") return false
        val media = mediaTime(r, mdia) ?: return null
        val edts = r.child(trak, "edts") ?: return false
        val elst = r.child(edts, "elst") ?: return false
        val edits = readEdits(r.body(elst, ELST_HEADER.toLong()) ?: return null) ?: return null
        return isTrimmed(edits, media, movieTs)
    }

    private class MediaTime(val timescale: Long, val duration: Long?)

    private fun mediaTime(r: Reader, mdia: Box): MediaTime? {
        val mdhd = r.child(mdia, "mdhd") ?: return null
        val body = r.body(mdhd, 20) ?: return null
        val bb = ByteBuffer.wrap(body)
        val v1 = body[0].toInt() == 1
        if (v1 && body.size < 32) return null
        val timescale = (if (v1) bb.getInt(20) else bb.getInt(12)).toLong() and UINT_MASK
        val raw = if (v1) bb.getLong(24) else bb.getInt(16).toLong() and UINT_MASK
        val unknown = raw < 0 || raw == UINT_MASK
        if (timescale <= 0) return null
        return MediaTime(timescale, if (unknown) null else raw)
    }

    private class Edit(val duration: Long, val mediaTime: Long)

    /** Null when the entry count does not fit the body. Mediatime -1 is an empty edit. */
    private fun readEdits(body: ByteArray): List<Edit>? {
        if (body.size < ELST_HEADER) return null
        val bb = ByteBuffer.wrap(body)
        val v1 = body[0].toInt() == 1
        val entrySize = if (v1) 20 else 12
        val count = bb.getInt(4).toLong() and UINT_MASK
        if (count * entrySize > body.size - ELST_HEADER) return null
        return List(count.toInt()) { i ->
            val at = ELST_HEADER + i * entrySize
            if (v1) {
                Edit(bb.getLong(at), bb.getLong(at + 8))
            } else {
                Edit(bb.getInt(at).toLong() and UINT_MASK, bb.getInt(at + 4).toLong())
            }
        }
    }

    private fun isTrimmed(edits: List<Edit>, media: MediaTime, movieTs: Long): Boolean {
        val mediaEdits = edits.filter { it.mediaTime >= 0 }
        // A track with no media edit shows nothing we can keep exactly: treat as trimmed.
        if (mediaEdits.isEmpty()) return true
        if (mediaEdits.size > 1) return true
        if (mediaEdits[0].mediaTime * 10 > media.timescale) return true
        val duration = media.duration ?: return false
        val presentationSec = edits.sumOf { it.duration }.toDouble() / movieTs
        val mediaSec = duration.toDouble() / media.timescale
        return mediaSec - presentationSec > TRIM_TOLERANCE_SEC
    }

    private fun <T> withReader(file: File, block: (Reader) -> T?): T? =
        try {
            RandomAccessFile(file, "r").use { block(Reader(it)) }
        } catch (e: IOException) {
            null
        }

    private class Box(val type: String, val bodyStart: Long, val end: Long)

    private class Reader(private val raf: RandomAccessFile) {
        val length: Long = raf.length()

        /** Boxes in [from, to). Null when a size is nonsense or a box runs past [to]. */
        fun boxes(from: Long, to: Long): List<Box>? {
            val out = ArrayList<Box>()
            var at = from
            while (at < to) {
                val box = header(at, to) ?: return null
                out.add(box)
                at = box.end
            }
            return out
        }

        fun children(parent: Box): List<Box>? = boxes(parent.bodyStart, parent.end)

        fun child(parent: Box, type: String): Box? = children(parent)?.firstOrNull { it.type == type }

        /**
         * The body bytes, or null when it is shorter than [min], larger than [max], or
         * cannot be read. [min] is the fewest bytes the caller reads, so a short box
         * is null, not an index error.
         */
        fun body(box: Box, min: Long, max: Long = MAX_BODY_BYTES): ByteArray? {
            val size = box.end - box.bodyStart
            if (size < min || size > max) return null
            raf.seek(box.bodyStart)
            val out = ByteArray(size.toInt())
            raf.readFully(out)
            return out
        }

        private fun header(at: Long, to: Long): Box? {
            if (to - at < MIN_HEADER) return null
            raf.seek(at)
            val size32 = raf.readInt().toLong() and UINT_MASK
            val typeBytes = ByteArray(4)
            raf.readFully(typeBytes)
            val type = String(typeBytes, Charsets.ISO_8859_1)
            return when (size32) {
                // Zero means the box runs to the end of its parent.
                0L -> Box(type, at + MIN_HEADER, to)
                1L -> largeHeader(at, to, type)
                else -> sized(at, to, type, size32, MIN_HEADER)
            }
        }

        private fun largeHeader(at: Long, to: Long, type: String): Box? {
            if (to - at < LARGE_HEADER) return null
            return sized(at, to, type, raf.readLong(), LARGE_HEADER)
        }

        /** Null when the size is shorter than its header or runs past [to]. */
        private fun sized(at: Long, to: Long, type: String, size: Long, headerLen: Long): Box? {
            if (size < headerLen || size > to - at) return null
            return Box(type, at + headerLen, at + size)
        }
    }

    private const val MIN_HEADER = 8L
    private const val LARGE_HEADER = 16L
    private const val ELST_HEADER = 8
    private const val TRIM_TOLERANCE_SEC = 0.1
    private const val UINT_MASK = 0xFFFFFFFFL
}
