package io.justus.app

import io.justus.app.photo.Originals
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayOutputStream
import java.io.File
import java.io.IOException
import java.io.OutputStream

class SaveOutTest {
    @get:Rule val tmp = TemporaryFolder()

    private class Row(val name: String, val kind: SaveKind) {
        val bytes = ByteArrayOutputStream()
        var isShown = false
    }

    private class FakeStore : SaveStore<Row> {
        val rows = mutableListOf<Row>()
        var refused: Set<SavePlace> = emptySet()
        var openError: Pair<String, Exception>? = null
        var publishError: String? = null
        var deleteError: String? = null

        override fun insert(name: String, kind: SaveKind): Row {
            require(kind.place !in refused) { "MIME type cannot be inserted" }
            return Row(name, kind).also { rows += it }
        }

        override fun open(row: Row): OutputStream {
            openError?.let { (name, error) -> if (row.name == name) throw error }
            return row.bytes
        }

        override fun publish(row: Row) {
            if (row.name == publishError) throw IOException("not shown")
            row.isShown = true
        }

        override fun delete(row: Row) {
            if (row.name == deleteError) throw IOException("not deleted")
            rows -= row
        }
    }

    private val store = FakeStore()
    private var free = Long.MAX_VALUE
    private val saveOut = SaveOut(store) { free }

    private fun file(name: String, bytes: ByteArray = name.toByteArray()): File =
        File(tmp.root, name).apply { writeBytes(bytes) }

    private fun three() = listOf(file("justus-a.jpg"), file("justus-b.mp4"), file("justus-c.bin"))

    @Test fun `saves every file as it is, under its own name`() {
        val large = ByteArray(200_001) { (it * 31).toByte() }
        assertEquals(2, saveOut.save(listOf(file("justus-a.heic", large), file("justus-b.bin"))))
        assertEquals(listOf("justus-a.heic", "justus-b.bin"), store.rows.map { it.name })
        assertArrayEquals(large, store.rows[0].bytes.toByteArray())
        assertEquals(listOf(true, true), store.rows.map { it.isShown })
    }

    @Test fun `tells the folder and type from the ending`() {
        val kinds = listOf("jpg", "jpeg", "png", "gif", "webp", "heic", "avif", "dng", "mp4", "bin", "txt").map {
            val kind = saveKind("justus-a.$it")
            "$it ${kind.mimeType} ${kind.place.folder}"
        }
        val expected = listOf(
            "jpg image/jpeg Pictures/Justus",
            "jpeg image/jpeg Pictures/Justus",
            "png image/png Pictures/Justus",
            "gif image/gif Pictures/Justus",
            "webp image/webp Pictures/Justus",
            "heic image/heic Pictures/Justus",
            "avif image/avif Pictures/Justus",
            "dng image/x-adobe-dng Pictures/Justus",
            "mp4 video/mp4 Movies/Justus",
            "bin application/octet-stream Download/Justus",
            "txt application/octet-stream Download/Justus",
        )
        assertEquals(expected, kinds)
    }

    @Test fun `puts a type the phone does not take in Downloads`() {
        store.refused = setOf(SavePlace.PICTURES)
        saveOut.save(listOf(file("justus-a.heic")))
        assertEquals(SaveKind(SavePlace.DOWNLOADS, "image/heic"), store.rows.single().kind)
    }

    @Test fun `leaves nothing when a file cannot be written`() {
        store.openError = "justus-b.mp4" to IOException("broken")
        val error = assertThrows(IOException::class.java) { saveOut.save(three()) }
        assertEquals("broken", error.message)
        assertEquals(emptyList<Row>(), store.rows)
    }

    @Test fun `leaves nothing when a later file cannot be shown`() {
        store.publishError = "justus-c.bin"
        assertThrows(IOException::class.java) { saveOut.save(three()) }
        assertEquals(emptyList<Row>(), store.rows)
    }

    @Test fun `leaves nothing when a later file has no place at all`() {
        store.refused = setOf(SavePlace.MOVIES, SavePlace.DOWNLOADS)
        assertThrows(IllegalArgumentException::class.java) { saveOut.save(three()) }
        assertEquals(emptyList<Row>(), store.rows)
    }

    @Test fun `deletes the others when one cannot be deleted`() {
        store.publishError = "justus-c.bin"
        store.deleteError = "justus-a.jpg"
        val error = assertThrows(IOException::class.java) { saveOut.save(three()) }
        assertEquals("not shown", error.message)
        assertEquals(listOf("justus-a.jpg"), store.rows.map { it.name })
    }

    @Test fun `makes no file when the phone has too little room`() {
        val files = three()
        val needed = files.sumOf { it.length() } + Originals.RESERVE_BYTES
        store.openError = "justus-a.jpg" to IOException("a file was made")
        free = needed - 1
        assertThrows(SaveNoSpace::class.java) { saveOut.save(files) }
        store.openError = null
        free = needed
        assertEquals(3, saveOut.save(files))
    }

    @Test fun `says the phone is full when it fills up on the way`() {
        val full = IOException("write failed", IOException("ENOSPC (No space left on device)"))
        store.openError = "justus-c.bin" to full
        assertThrows(SaveNoSpace::class.java) { saveOut.save(three()) }
        assertEquals(emptyList<Row>(), store.rows)
    }
}
