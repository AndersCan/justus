package io.justus.app.photo

import android.net.Uri
import android.provider.MediaStore
import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.justus.app.MediaSaveStore
import io.justus.app.SaveKind
import io.justus.app.SaveOut
import io.justus.app.SaveStore
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.IOException
import java.util.UUID

/** Saves into the phone's real MediaStore, and removes what it added. */
@RunWith(AndroidJUnit4::class)
class SaveOutPhoneTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val resolver = app.contentResolver
    private val dir = File(app.cacheDir, "save-out-test").apply { mkdirs() }
    private val rows = mutableListOf<Uri>()

    /** The real store, remembering its rows. */
    private inner class Store(private val failsToShow: String? = null) : SaveStore<Uri> {
        private val real = MediaSaveStore(resolver)

        override fun insert(name: String, kind: SaveKind) = real.insert(name, kind).also { rows += it }
        override fun open(row: Uri) = real.open(row)
        override fun delete(row: Uri) = real.delete(row)
        override fun publish(row: Uri) {
            if (failsToShow != null && about(row)?.first == failsToShow) throw IOException("not shown")
            real.publish(row)
        }
    }

    @After
    fun cleanUp() {
        // Android refuses to delete a row that is gone.
        for (row in rows) if (about(row) != null) resolver.delete(row, null, null)
        dir.deleteRecursively()
    }

    private fun photo(): File = File(dir, "justus-${UUID.randomUUID()}.jpg").also {
        PhotoFixtures.save(PhotoFixtures.halves(), it)
        PhotoFixtures.addCameraDetails(it)
    }

    private fun unknown(): File =
        File(dir, "justus-${UUID.randomUUID()}.bin").apply { writeText("a format from the future") }

    /** Name and folder, or null when the row is gone. */
    private fun about(row: Uri): Pair<String, String>? {
        val columns = arrayOf(MediaStore.MediaColumns.DISPLAY_NAME, MediaStore.MediaColumns.RELATIVE_PATH)
        return resolver.query(row, columns, null, null, null)!!.use {
            if (it.moveToFirst()) it.getString(0) to it.getString(1) else null
        }
    }

    private fun bytesOf(uri: Uri): ByteArray = resolver.openInputStream(uri)!!.use { it.readBytes() }

    @Test
    fun aSavedPhotoKeepsEveryByteWithPlaceAndCamera() {
        val files = listOf(photo(), unknown())

        assertEquals(2, SaveOut(Store(), MediaSaveStore::freeBytes).save(files))

        assertEquals(listOf(files[0].name to "Pictures/Justus/", files[1].name to "Download/Justus/"), rows.map(::about))
        for ((file, row) in files.zip(rows)) assertArrayEquals(file.readBytes(), bytesOf(row))
    }

    @Test
    fun aFailedSaveLeavesNoRow() {
        val files = listOf(photo(), unknown())

        assertThrows(IOException::class.java) {
            SaveOut(Store(failsToShow = files[1].name), MediaSaveStore::freeBytes).save(files)
        }

        assertEquals(2, rows.size)
        assertTrue(rows.all { about(it) == null })
    }

    @Test
    fun aSharedFileIsHandedOverAsItIs() {
        for (file in listOf(photo(), unknown())) {
            val uri = FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", file)
            assertArrayEquals(file.readBytes(), bytesOf(uri))
        }
    }
}
