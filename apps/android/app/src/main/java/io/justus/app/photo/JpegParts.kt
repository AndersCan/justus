package io.justus.app.photo

/**
 * A JPEG as the system writes it: one picture, or two when it has an HDR layer. The layer is then a
 * second JPEG behind the first, found through the MPF segment of the first. Plain Kotlin, so JVM tests
 * can call it. Throws [IllegalArgumentException] for a file it cannot follow.
 */
internal class JpegParts(private val bytes: ByteArray) {
    /** From its marker up to the next one. */
    private class Segment(val marker: Int, val start: Int, val end: Int) {
        val body: Int get() = start + SEGMENT_HEAD_BYTES
    }

    /** Where the table of pictures keeps its numbers. Offsets count from [origin]. */
    private class PictureTable(val origin: Int, val first: Int) {
        val second: Int get() = first + TABLE_ENTRY_BYTES
    }

    private val photo = segments(0)
    private val table = photo.firstOrNull { it.startsWith(APP2, MPF) }?.let(::pictureTable)
    private val layerStart = table?.let { it.origin + int32(it.second + OFFSET_FIELD) }
    private val layer = layerStart?.let(::segments).orEmpty()

    /** Android 14 and Google's own apps read this form. */
    val hasGoogleLayer: Boolean get() = layer.any { it.startsWith(APP1, XMP) && it.contains(GOOGLE_LAYER) }

    /** The standard form, which Apple reads too. */
    val hasIsoLayer: Boolean get() = layer.any { it.startsWith(APP2, ISO_LAYER) }

    /** The same file without the EXIF of either picture. */
    fun withoutExif(): ByteArray {
        val cuts = (photo + layer).filter { it.startsWith(APP1, EXIF) }
        if (cuts.isEmpty()) return bytes
        val edited = bytes.copyOf()
        if (table != null && layerStart != null) correctSizes(edited, table, layerStart, cuts)
        val kept = java.io.ByteArrayOutputStream(bytes.size)
        var at = 0
        for (cut in cuts) {
            kept.write(edited, at, cut.start - at)
            at = cut.end
        }
        kept.write(edited, at, edited.size - at)
        return kept.toByteArray()
    }

    /** Both forms note how long the layer is, and the table also where it starts. */
    private fun correctSizes(edited: ByteArray, table: PictureTable, layerStart: Int, cuts: List<Segment>) {
        val (fromPhoto, fromLayer) = cuts.partition { it.start < layerStart }
        val photoCut = fromPhoto.sumOf { it.end - it.start }
        val layerCut = fromLayer.sumOf { it.end - it.start }
        val beforeLayer = fromPhoto.filter { it.start > table.origin }.sumOf { it.end - it.start }
        putInt32(edited, table.first + SIZE_FIELD, int32(table.first + SIZE_FIELD) - photoCut)
        putInt32(edited, table.second + SIZE_FIELD, int32(table.second + SIZE_FIELD) - layerCut)
        putInt32(edited, table.second + OFFSET_FIELD, int32(table.second + OFFSET_FIELD) - beforeLayer)

        val xmp = photo.firstOrNull { it.startsWith(APP1, XMP) } ?: return
        val noted = LAYER_LENGTH.find(xmp.text()) ?: return
        val length = noted.groupValues[1].toInt() - layerCut
        // Spaces make up for a digit less, so nothing behind it moves.
        val corrected = "Item:Length=\"$length\"".padEnd(noted.value.length)
        corrected.toByteArray(Charsets.ISO_8859_1).copyInto(edited, xmp.start + noted.range.first)
    }

    /** The segments of the picture at [start], up to its pixels. */
    private fun segments(start: Int): List<Segment> {
        require(start >= 0 && uint16(start) == START_OF_IMAGE) { "no picture at $start" }
        val found = mutableListOf<Segment>()
        var at = start + 2
        while (true) {
            val marker = uint16(at)
            require(marker > FIRST_MARKER) { "no marker at $at" }
            if (marker == START_OF_SCAN) return found
            val end = at + 2 + uint16(at + 2)
            require(end >= at + SEGMENT_HEAD_BYTES && end <= bytes.size) { "segment too long at $at" }
            found += Segment(marker, at, end)
            at = end
        }
    }

    private fun pictureTable(mpf: Segment): PictureTable? {
        val origin = mpf.body + MPF.length
        require(uint16(origin) == BIG_ENDIAN) { "unknown byte order" }
        val fields = origin + int32(origin + 4)
        for (i in 0 until uint16(fields)) {
            val field = fields + 2 + i * TABLE_FIELD_BYTES
            if (uint16(field) != PICTURES_FIELD) continue
            val hasTwo = int32(field + 4) >= 2 * TABLE_ENTRY_BYTES
            return if (hasTwo) PictureTable(origin, origin + int32(field + 8)) else null
        }
        return null
    }

    private fun Segment.text() = String(bytes, start, end - start, Charsets.ISO_8859_1)

    private fun Segment.contains(text: String) = text().contains(text)

    private fun Segment.startsWith(marker: Int, name: String) =
        this.marker == marker && text().startsWith(name, SEGMENT_HEAD_BYTES)

    private fun uint8(at: Int): Int {
        require(at in bytes.indices) { "file ends before $at" }
        return bytes[at].toInt() and 0xff
    }

    private fun uint16(at: Int): Int = uint8(at) shl 8 or uint8(at + 1)

    private fun int32(at: Int): Int = uint16(at) shl 16 or uint16(at + 2)

    private fun putInt32(target: ByteArray, at: Int, value: Int) {
        for (i in 0 until 4) target[at + i] = (value shr (24 - 8 * i)).toByte()
    }

    private companion object {
        const val START_OF_IMAGE = 0xffd8
        const val START_OF_SCAN = 0xffda
        const val FIRST_MARKER = 0xff00
        const val APP1 = 0xffe1
        const val APP2 = 0xffe2

        /** The marker, then the length. */
        const val SEGMENT_HEAD_BYTES = 4

        const val EXIF = "Exif\u0000"
        const val XMP = "http://ns.adobe.com/xap/1.0/\u0000"
        const val MPF = "MPF\u0000"
        const val ISO_LAYER = "urn:iso:std:iso:ts:21496:-1\u0000"
        const val GOOGLE_LAYER = "http://ns.adobe.com/hdr-gain-map/1.0/"
        val LAYER_LENGTH = Regex("""Item:Length="(\d+)"""")

        const val BIG_ENDIAN = 0x4d4d
        const val PICTURES_FIELD = 0xb002
        const val TABLE_FIELD_BYTES = 12

        /** Attributes, size, offset and two links to other pictures. */
        const val TABLE_ENTRY_BYTES = 16
        const val SIZE_FIELD = 4
        const val OFFSET_FIELD = 8
    }
}
