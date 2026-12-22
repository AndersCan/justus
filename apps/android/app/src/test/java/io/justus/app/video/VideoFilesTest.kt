package io.justus.app.video

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID

class VideoFilesTest {
    @get:Rule
    val tmp = TemporaryFolder()

    private fun files(): VideoFiles = VideoFiles(File(tmp.root, "staging"))

    private fun sha256(bytes: ByteArray): String =
        MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it.toInt() and 0xff) }

    private fun noStop(): Boolean = false

    @Test
    fun find_rejects_path_tricks_and_empty_ids() {
        val files = files()
        files.create()
        assertNull(files.find("../x"))
        assertNull(files.find("../../" + tmp.root.name))
        assertNull(files.find(""))
    }

    @Test
    fun find_returns_null_for_a_random_uuid_never_created() {
        assertNull(files().find(UUID.randomUUID().toString()))
    }

    @Test
    fun find_returns_the_created_staged_video() {
        val files = files()
        val staged = files.create()
        assertEquals(staged.dir, files.find(staged.id)?.dir)
    }

    @Test
    fun release_twice_is_safe_and_removes_everything() {
        val files = files()
        val staged = files.create()
        staged.source.writeText("x")
        files.release(staged.id)
        files.release(staged.id)
        assertFalse(staged.dir.exists())
        assertNull(files.find(staged.id))
    }

    @Test
    fun copyIn_reports_size_and_sha256_of_a_multi_chunk_input() {
        val files = files()
        val staged = files.create()
        val data = ByteArray(200_000) { (it * 31 % 251).toByte() }
        val result = files.copyIn(ByteArrayInputStream(data), staged.source, ::noStop)
        assertEquals(Copied(data.size.toLong(), sha256(data)), result)
        assertTrue(data.contentEquals(staged.source.readBytes()))
    }

    @Test
    fun stop_request_mid_copy_leaves_no_partial_file() {
        val files = files()
        val staged = files.create()
        val data = ByteArray(300_000)
        var checks = 0
        try {
            files.copyIn(ByteArrayInputStream(data), staged.source) { ++checks > 2 }
            fail("expected CANCELLED")
        } catch (e: VideoFailure) {
            assertEquals(VideoError.CANCELLED, e.error)
        }
        assertFalse(staged.source.exists())
    }

    @Test
    fun failing_stream_leaves_no_partial_file() {
        val files = files()
        val staged = files.create()
        val broken = object : InputStream() {
            var served = 0
            override fun read(): Int = throw IOException("boom")
            override fun read(b: ByteArray, off: Int, len: Int): Int {
                if (served == 0) {
                    served = 1
                    b.fill(1, off, off + len)
                    return len
                }
                throw IOException("boom")
            }
        }
        try {
            files.copyIn(broken, staged.source, ::noStop)
            fail("expected UNREADABLE")
        } catch (e: VideoFailure) {
            assertEquals(VideoError.UNREADABLE, e.error)
        }
        assertFalse(staged.source.exists())
    }

    @Test
    fun clear_removes_every_staged_video() {
        val files = files()
        val a = files.create()
        val b = files.create()
        a.source.writeText("a")
        b.source.writeText("b")
        files.clear()
        assertFalse(File(tmp.root, "staging").exists())
        assertNull(files.find(a.id))
        assertNull(files.find(b.id))
    }

    @Test
    fun moveInTakesTheFileAwayAndHashesItLikeACopy() {
        val dir = java.nio.file.Files.createTempDirectory("move-in").toFile()
        val files = VideoFiles(File(dir, "staging"))
        val shared = File(dir, "0.video").apply { writeText("waves") }
        val copied = files.copyIn(shared.inputStream(), files.create().source) { false }
        val staged = files.create()
        assertEquals(copied.sha256, files.moveIn(shared, staged.source))
        assertEquals("waves", staged.source.readText())
        assertEquals(false, shared.exists())
    }
}
