package io.justus.app.video

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer

/**
 * Removes the `free` box that Media3's MP4 muxer leaves before `mdat`. The muxer
 * reserves 400,000 bytes for `moov` up front; an unused reserve would otherwise be
 * zeros in every output, read by a player before the first frame.
 *
 * The change is made in place. That is safe because the output is only handed over
 * after this step, and a failed job deletes it.
 */
object ReservedSpace {
    private const val MAX_MOOV = 32L * 1024 * 1024
    private const val COPY_BUF = 1 shl 20
    private const val HEAD_MAX = 16L
    private const val UINT_MASK = 0xFFFFFFFFL

    /** Removes the first top-level `free` box before `mdat`. Anything not understood is left untouched. */
    fun close(file: File) {
        val plan = readPlan(file) ?: return
        apply(file, plan)
    }

    private class Box(val type: String, val start: Long, val size: Long, val headerLen: Long) {
        val end: Long get() = start + size
        val bodyStart: Long get() = start + headerLen
    }

    private class Table(val entries: Long, val count: Int, val wide: Boolean)

    private class Plan(val free: Box, val moov: Box, val moovBytes: ByteArray)

    private fun readPlan(file: File): Plan? = try {
        RandomAccessFile(file, "r").use { plan(it) }
    } catch (e: IOException) {
        null
    }

    private fun plan(raf: RandomAccessFile): Plan? {
        val len = raf.length()
        val top = topLevel(raf, len) ?: return null
        if (top.any { it.type == "moof" }) return null
        val moovs = top.filter { it.type == "moov" }
        if (moovs.size != 1) return null
        val moov = moovs[0]
        if (moov.size > MAX_MOOV) return null
        val mdatAt = top.indexOfFirst { it.type == "mdat" }
        if (mdatAt < 0) return null
        val free = top.subList(0, mdatAt).firstOrNull { it.type == "free" } ?: return null

        val m = ByteArray(moov.size.toInt())
        raf.seek(moov.start)
        raf.readFully(m)
        val tables = movieTables(m, moov.headerLen) ?: return null
        for (table in tables) {
            if (!shiftTable(m, table, free)) return null
        }
        return Plan(free, moov, m)
    }

    /** Top-level boxes of the file. Null when a header is short or a size is nonsense. */
    private fun topLevel(raf: RandomAccessFile, len: Long): List<Box>? {
        val out = ArrayList<Box>()
        var at = 0L
        while (at < len) {
            val n = minOf(HEAD_MAX, len - at).toInt()
            if (n < 8) return null
            val head = ByteArray(n)
            raf.seek(at)
            raf.readFully(head)
            val box = header(head, at, len) ?: return null
            out.add(box)
            at = box.end
        }
        return out
    }

    /** Boxes of [m] in [from, to). Offsets are relative to the start of [m]. */
    private fun boxes(m: ByteArray, from: Long, to: Long): List<Box>? {
        val out = ArrayList<Box>()
        var at = from
        while (at < to) {
            val head = m.copyOfRange(at.toInt(), minOf(at + HEAD_MAX, to).toInt())
            val box = header(head, at, to) ?: return null
            out.add(box)
            at = box.end
        }
        return out
    }

    private fun children(m: ByteArray, parent: Box): List<Box>? = boxes(m, parent.bodyStart, parent.end)

    private fun child(m: ByteArray, parent: Box, type: String): Box? =
        children(m, parent)?.firstOrNull { it.type == type }

    /** Null when [head] is too short or the size is shorter than its header or runs past [to]. */
    private fun header(head: ByteArray, at: Long, to: Long): Box? {
        if (head.size < 8) return null
        val bb = ByteBuffer.wrap(head)
        val type = String(head, 4, 4, Charsets.ISO_8859_1)
        val size: Long
        val headerLen: Long
        when (val size32 = bb.getInt(0).toLong() and UINT_MASK) {
            // Zero means the box runs to the end of its parent.
            0L -> { size = to - at; headerLen = 8L }
            1L -> {
                if (head.size < 16) return null
                size = bb.getLong(8)
                headerLen = 16L
            }
            else -> { size = size32; headerLen = 8L }
        }
        if (size < headerLen || size > to - at) return null
        return Box(type, at, size, headerLen)
    }

    /**
     * The stco or co64 table of every track, reached through moov/trak/mdia/minf/stbl.
     * Null when the movie is fragmented, has no track, or a track lacks exactly one table.
     */
    private fun movieTables(m: ByteArray, moovHeaderLen: Long): List<Table>? {
        val kids = boxes(m, moovHeaderLen, m.size.toLong()) ?: return null
        if (kids.any { it.type == "mvex" || it.type == "moof" }) return null
        val traks = kids.filter { it.type == "trak" }
        if (traks.isEmpty()) return null
        val out = ArrayList<Table>()
        for (trak in traks) {
            val mdia = child(m, trak, "mdia") ?: return null
            val minf = child(m, mdia, "minf") ?: return null
            val stbl = child(m, minf, "stbl") ?: return null
            val tables = children(m, stbl)?.filter { it.type == "stco" || it.type == "co64" } ?: return null
            if (tables.size != 1) return null
            val box = tables[0]
            val wide = box.type == "co64"
            val bodyStart = box.bodyStart
            val bodyEnd = box.end
            if (bodyEnd - bodyStart < 8) return null
            val count = ByteBuffer.wrap(m).getInt(bodyStart.toInt() + 4).toLong() and UINT_MASK
            val entryLen = if (wide) 8L else 4L
            if (bodyEnd - bodyStart - 8 < count * entryLen) return null
            out.add(Table(bodyStart + 8, count.toInt(), wide))
        }
        return out
    }

    /**
     * Subtracts the free box size from every offset at or past the end of [free].
     * An offset inside the free box, or a negative co64 value, makes the table malformed.
     * Returns false without a partial success being used: the caller then leaves the file alone.
     */
    private fun shiftTable(m: ByteArray, table: Table, free: Box): Boolean {
        val bb = ByteBuffer.wrap(m)
        val step = if (table.wide) 8 else 4
        for (i in 0 until table.count) {
            val pos = (table.entries + i.toLong() * step).toInt()
            val value: Long
            if (table.wide) {
                value = bb.getLong(pos)
                if (value < 0) return false
            } else {
                value = bb.getInt(pos).toLong() and UINT_MASK
            }
            if (value >= free.start && value < free.end) return false
            if (value >= free.end) {
                val moved = value - free.size
                if (table.wide) bb.putLong(pos, moved) else bb.putInt(pos, moved.toInt())
            }
        }
        return true
    }

    private fun apply(file: File, plan: Plan) {
        RandomAccessFile(file, "rw").use { raf ->
            // Patch moov at its current place first; the shift below then moves it too.
            raf.seek(plan.moov.start)
            raf.write(plan.moovBytes)
            shiftDown(raf, plan.free)
        }
    }

    /** Moves every byte after [free] down over it, front to back, then shortens the file. */
    private fun shiftDown(raf: RandomAccessFile, free: Box) {
        val len = raf.length()
        val buf = ByteArray(COPY_BUF)
        var from = free.end
        var to = free.start
        while (from < len) {
            val n = minOf(buf.size.toLong(), len - from).toInt()
            raf.seek(from)
            raf.readFully(buf, 0, n)
            raf.seek(to)
            raf.write(buf, 0, n)
            from += n
            to += n
        }
        raf.setLength(len - free.size)
    }
}
