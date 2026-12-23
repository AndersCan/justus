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
     * True when a video or sound track is trimmed or cut: more than one media edit, an
     * edit at another speed, or stored media before or after the edit. A hidden frame
     * counts; up to 0.1 s of hidden sound is an encoder's padding. Null when the file is not MP4/MOV or is malformed.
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

    /**
     * True when the file ends inside a box that holds the video. The index in front may
     * still promise the whole length, and a player then stops early without an error.
     */
    fun isCutOff(file: File): Boolean = withReader(file) { it.isCutOff() } ?: false

    /**
     * How long the last frame stays. A screen recording gets no new frames while nothing
     * moves, and a muxer may not keep that time. Zero when the file does not say.
     */
    fun lastFrameMs(file: File): Long = withReader(file) { r ->
        val moov = topLevel(r, "moov") ?: return@withReader null
        val mdia = r.children(moov)?.filter { it.type == "trak" }
            ?.mapNotNull { r.child(it, "mdia") }
            ?.firstOrNull { kindOf(r, it) == "vide" } ?: return@withReader null
        val timescale = mediaTimescale(r, mdia) ?: return@withReader null
        sampleTimes(r, mdia)?.let { (it.end - it.lastFrom) * 1000 / timescale }
    } ?: 0

    private fun kindOf(r: Reader, mdia: Box): String? =
        r.child(mdia, "hdlr")?.let { r.body(it, 12) }?.let { String(it, 8, 4, Charsets.ISO_8859_1) }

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
        val kind = kindOf(r, mdia) ?: return null
        if (kind != "vide" && kind != "soun") return false
        val timescale = mediaTimescale(r, mdia) ?: return null
        val edts = r.child(trak, "edts") ?: return false
        val elst = r.child(edts, "elst") ?: return false
        val edits = readEdits(r.body(elst, ELST_HEADER.toLong()) ?: return null) ?: return null
        // Without sample times, as in a fragmented file, nothing shows that the edit hides nothing.
        val times = sampleTimes(r, mdia) ?: return true
        return isTrimmed(edits, Media(timescale, times, isVideo = kind == "vide"), movieTs)
    }

    private class Media(val timescale: Long, val times: SampleTimes, val isVideo: Boolean) {
        val hiddenAllowedSec: Double
            get() = if (isVideo) {
                HIDDEN_FRAME_SHARE * (times.end - times.start) / times.count / timescale
            } else {
                SOUND_PADDING_SEC
            }
    }

    private fun mediaTimescale(r: Reader, mdia: Box): Long? {
        val mdhd = r.child(mdia, "mdhd") ?: return null
        val body = r.body(mdhd, 20) ?: return null
        val v1 = body[0].toInt() == 1
        if (v1 && body.size < 32) return null
        val timescale = ByteBuffer.wrap(body).getInt(if (v1) 20 else 12).toLong() and UINT_MASK
        return timescale.takeIf { it > 0 }
    }

    private fun sampleTimes(r: Reader, mdia: Box): SampleTimes? {
        val minf = r.child(mdia, "minf") ?: return null
        val stbl = r.child(minf, "stbl") ?: return null
        val stts = r.child(stbl, "stts")?.let { r.body(it, 8) } ?: return null
        val ctts = r.child(stbl, "ctts")?.let { r.body(it, 8) ?: return null }
        return SampleTimes.read(stts, ctts)
    }

    private class Edit(val duration: Long, val mediaTime: Long, val rate: Int)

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
                Edit(bb.getLong(at), bb.getLong(at + 8), bb.getInt(at + 16))
            } else {
                Edit(bb.getInt(at).toLong() and UINT_MASK, bb.getInt(at + 4).toLong(), bb.getInt(at + 8))
            }
        }
    }

    private fun isTrimmed(edits: List<Edit>, media: Media, movieTs: Long): Boolean {
        // A track with no media edit shows nothing we can keep exactly: treat as trimmed.
        val edit = edits.filter { it.mediaTime >= 0 }.singleOrNull() ?: return true
        if (edit.rate != NORMAL_SPEED) return true
        val beforeSec = (edit.mediaTime - media.times.start).toDouble() / media.timescale
        // A length of zero means up to the end of the media.
        val shownSec = edit.duration.toDouble() / movieTs
        val storedSec = (media.times.end - edit.mediaTime).toDouble() / media.timescale
        val afterSec = if (edit.duration == 0L) 0.0 else storedSec - shownSec
        return maxOf(beforeSec, afterSec) > media.hiddenAllowedSec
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

        fun isCutOff(): Boolean {
            var at = 0L
            while (length - at >= MIN_HEADER) {
                val box = header(at, Long.MAX_VALUE) ?: return false
                // The end is open: the box runs to the end of the file.
                if (box.end == Long.MAX_VALUE) return false
                if (box.end > length) return box.type in FOOTAGE_BOXES
                at = box.end
            }
            return false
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

    private val FOOTAGE_BOXES = setOf("moov", "mdat", "moof")
    private const val MIN_HEADER = 8L
    private const val LARGE_HEADER = 16L
    private const val ELST_HEADER = 8
    private const val NORMAL_SPEED = 0x10000
    private const val SOUND_PADDING_SEC = 0.1

    /** Of a frame: a file may round its times, but a whole hidden frame is a trim. */
    private const val HIDDEN_FRAME_SHARE = 0.9
    private const val UINT_MASK = 0xFFFFFFFFL
}
