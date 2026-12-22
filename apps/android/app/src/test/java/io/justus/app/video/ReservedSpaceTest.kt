package io.justus.app.video

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer

class ReservedSpaceTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private enum class Layout { MOOV_FIRST, FREE_FIRST }

    /**
     * A movie with two tracks of two chunks each, pointing into an mdat whose payload
     * is larger than the 1 MB copy buffer. With [withFree], a 400,000-byte free box sits
     * before mdat, as Media3 writes it; the offsets then include that box.
     */
    private fun build(withFree: Boolean, layout: Layout, co64: Boolean): ByteArray {
        val tracks = 2
        val chunks = 2
        val payload = ByteArray(3_000_000) { (it * 31 + it / 256).toByte() }
        val chunkLen = payload.size / (tracks * chunks)
        val ftyp = box("ftyp", ascii("isom"), u32(0x200), ascii("isomiso2"))
        val free = if (withFree) box("free", ByteArray(FREE_SIZE - 8)) else ByteArray(0)
        val moovLen = moov(co64, tracks, chunks, List(tracks * chunks) { 0L }).size
        val moovFirst = layout == Layout.MOOV_FIRST
        val prefixLen = ftyp.size + free.size + (if (moovFirst) moovLen else 0)
        val dataStart = prefixLen.toLong() + 8
        val offsets = List(tracks * chunks) { dataStart + it * chunkLen }
        val moovBytes = moov(co64, tracks, chunks, offsets)
        val mdat = box("mdat", payload)
        return if (moovFirst) {
            ftyp + moovBytes + free + mdat
        } else {
            ftyp + free + mdat + moovBytes
        }
    }

    private fun closed(bytes: ByteArray): ByteArray {
        val f = tmp.newFile()
        f.writeBytes(bytes)
        ReservedSpace.close(f)
        return f.readBytes()
    }

    private fun assertClosesToReference(layout: Layout, co64: Boolean) {
        val withFree = build(true, layout, co64)
        val reference = build(false, layout, co64)
        val out = closed(withFree)
        assertEquals("size", reference.size, out.size)
        assertEquals("free box gone", -1, indexOfType(out, "free"))
        assertArrayEquals(reference, out)
    }

    @Test
    fun moovFirstStco() = assertClosesToReference(Layout.MOOV_FIRST, co64 = false)

    @Test
    fun moovFirstCo64() = assertClosesToReference(Layout.MOOV_FIRST, co64 = true)

    @Test
    fun freeFirstStco() = assertClosesToReference(Layout.FREE_FIRST, co64 = false)

    @Test
    fun freeFirstCo64() = assertClosesToReference(Layout.FREE_FIRST, co64 = true)

    @Test
    fun fileWithoutFreeIsUntouched() {
        val bytes = build(false, Layout.MOOV_FIRST, co64 = false)
        assertArrayEquals(bytes, closed(bytes))
    }

    @Test
    fun malformedTableIsUntouched() {
        val bytes = build(true, Layout.FREE_FIRST, co64 = false)
        // Set stco entry_count to a value far beyond the box size.
        val at = indexOfType(bytes, "stco")
        assertTrue("stco present", at >= 0)
        ByteBuffer.wrap(bytes).putInt(at + 8, 0x7fffffff)
        assertArrayEquals(bytes, closed(bytes))
    }

    private fun indexOfType(bytes: ByteArray, type: String): Int {
        val needle = ascii(type)
        for (i in 4 until bytes.size - 4) {
            if (bytes[i] == needle[0] && bytes[i + 1] == needle[1] &&
                bytes[i + 2] == needle[2] && bytes[i + 3] == needle[3]
            ) {
                return i
            }
        }
        return -1
    }

    private fun moov(co64: Boolean, tracks: Int, chunks: Int, offsets: List<Long>): ByteArray =
        box("moov", *Array(tracks) { t -> trak(co64, offsets.subList(t * chunks, (t + 1) * chunks)) })

    private fun trak(co64: Boolean, offsets: List<Long>): ByteArray {
        val table = if (co64) {
            box("co64", u32(0), u32(offsets.size), *offsets.map { u64(it) }.toTypedArray())
        } else {
            box("stco", u32(0), u32(offsets.size), *offsets.map { u32(it.toInt()) }.toTypedArray())
        }
        return box("trak", box("mdia", box("minf", box("stbl", table))))
    }

    private fun box(type: String, vararg parts: ByteArray): ByteArray {
        val body = ByteArrayOutputStream()
        parts.forEach { body.write(it) }
        val payload = body.toByteArray()
        return u32(8 + payload.size) + ascii(type) + payload
    }

    private fun ascii(s: String) = s.toByteArray(Charsets.ISO_8859_1)

    private fun u32(v: Int): ByteArray = ByteBuffer.allocate(4).putInt(v).array()

    private fun u64(v: Long): ByteArray = ByteBuffer.allocate(8).putLong(v).array()

    private companion object {
        const val FREE_SIZE = 400_000
    }
}
