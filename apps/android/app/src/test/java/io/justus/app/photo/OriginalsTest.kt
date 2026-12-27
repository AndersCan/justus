package io.justus.app.photo

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.nio.file.Files
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class OriginalsTest {
    private val dir = File(Files.createTempDirectory("originals").toFile(), "originals")
    private val jpeg = byteArrayOf(0xff.toByte(), 0xd8.toByte(), 0xff.toByte()) + ByteArray(200_000) { it.toByte() }
    private val plenty = { Long.MAX_VALUE }

    private fun head(text: String) = text.toByteArray(Charsets.ISO_8859_1)

    private fun refusal(originals: Originals, open: () -> InputStream?): Refusal {
        val refused = assertThrows(OriginalRefused::class.java) { originals.take(open) }
        assertEquals("a file was left", emptyList<File>(), dir.listFiles().orEmpty().toList())
        return refused.refusal
    }

    @Test
    fun theBytesStayTheSameAndNameTheFormat() {
        val kept = Originals(dir, plenty).take { ByteArrayInputStream(jpeg) }
        assertArrayEquals(jpeg, kept.readBytes())
        assertEquals("jpg", kept.extension)
        assertEquals(listOf(kept), dir.listFiles()!!.toList())
    }

    @Test
    fun aStreamThatGivesOneByteAtATimeStillTellsItsFormat() {
        val slow = object : InputStream() {
            private val source = ByteArrayInputStream(head("RIFF\u0000\u0000\u0000\u0000WEBPVP8 "))
            override fun read() = source.read()
            override fun read(b: ByteArray, off: Int, len: Int) = source.read(b, off, minOf(1, len))
        }
        assertEquals("webp", Originals(dir, plenty).take { slow }.extension)
    }

    @Test
    fun theExtensionComesFromTheFirstBytes() {
        val heads = mapOf(
            "ÿØÿá" to "jpg",
            "\u0089PNG\r\n\u001a\n" to "png",
            "RIFF\u0010\u0000\u0000\u0000WEBP" to "webp",
            "\u0000\u0000\u0000\u0018ftypheic\u0000\u0000\u0000\u0000mif1heic" to "heic",
            "\u0000\u0000\u0000\u001cftypmif1\u0000\u0000\u0000\u0000mif1miafheix" to "heic",
            "\u0000\u0000\u0000\u001cftypmif1\u0000\u0000\u0000\u0000mif1avifmiaf" to "bin",
            // The name of the format lies outside the box that lists the formats.
            "\u0000\u0000\u0000\u0014ftypisom\u0000\u0000\u0000\u0000mp42heic" to "bin",
            "II*\u0000" to "bin",
            "RIFF" to "bin",
            "" to "bin",
        )
        assertEquals(heads.values.toList(), heads.keys.map { photoExt(head(it)) })
    }

    @Test
    fun aPhotoOver100MillionBytesIsNotKept() {
        fun zeros(count: Long) = object : InputStream() {
            private var left = count
            override fun read() = throw UnsupportedOperationException()
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (left == 0L) return -1
                return minOf(len.toLong(), left).toInt().also { left -= it }
            }
        }
        val originals = Originals(dir, plenty)
        assertEquals(Refusal.TOO_LARGE, refusal(originals) { zeros(Originals.MAX_BYTES + 1) })
        assertEquals(Originals.MAX_BYTES, originals.take { zeros(Originals.MAX_BYTES) }.length())
        dir.deleteRecursively()
    }

    @Test
    fun aPhotoThatWouldFillThePhoneIsNotKept() {
        val written = { dir.listFiles().orEmpty().sumOf { it.length() } }
        val short = Originals(dir) { Originals.RESERVE_BYTES + jpeg.size - 1 - written() }
        assertEquals(Refusal.NO_SPACE, refusal(short) { ByteArrayInputStream(jpeg) })
        val enough = Originals(dir) { Originals.RESERVE_BYTES + jpeg.size - written() }
        assertEquals(jpeg.size.toLong(), enough.take { ByteArrayInputStream(jpeg) }.length())
    }

    @Test
    fun aPhotoThatCannotBeReadIsNotKept() {
        val broken = object : InputStream() {
            override fun read() = throw IOException("gone")
        }
        val originals = Originals(dir, plenty)
        assertEquals(Refusal.UNREADABLE, refusal(originals) { broken })
        assertEquals(Refusal.UNREADABLE, refusal(originals) { null })
        assertEquals(Refusal.UNREADABLE, refusal(originals) { throw SecurityException("no access") })
    }
}
