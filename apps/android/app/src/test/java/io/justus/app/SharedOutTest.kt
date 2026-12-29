package io.justus.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import java.io.File

class SharedOutTest {
    @get:Rule val tmp = TemporaryFolder()

    private fun cache(): File {
        File(tmp.root, "shared-out/abc-1").mkdirs()
        File(tmp.root, "shared-out/abc-1/justus-a.jpg").writeText("a")
        File(tmp.root, "shared-out/abc-1/justus-b.png").writeText("b")
        File(tmp.root, "shared-out/abc-1/justus-c.mp4").writeText("c")
        File(tmp.root, "justus-a.jpg").writeText("secret")
        return tmp.root
    }

    @Test fun `gives the files in the order asked`() {
        val files = sharedOut(cache(), "abc-1", listOf("justus-c.mp4", "justus-a.jpg"))
        assertEquals(listOf("justus-c.mp4", "justus-a.jpg"), files?.map { it.name })
    }

    @Test fun `gives no file for a bad batch`() {
        for (batch in listOf("", "../abc-1", "ABC-1", "abc_1", "a".repeat(65), "abc-1\n")) {
            assertNull(batch, sharedOut(cache(), batch, listOf("justus-a.jpg")))
        }
    }

    @Test fun `gives no file for a bad name`() {
        val names = listOf("../justus-a.jpg", "justus-a.jpg/..", "a.jpg", "justus-A.jpg", "justus-a.jpg\n", "justus-a", "")
        for (name in names) assertNull(name, sharedOut(cache(), "abc-1", listOf("justus-a.jpg", name)))
    }

    @Test fun `gives nothing for an empty list`() {
        assertNull(sharedOut(cache(), "abc-1", emptyList()))
    }

    @Test fun `gives nothing for more than 200 names`() {
        assertNull(sharedOut(cache(), "abc-1", List(201) { "justus-a.jpg" }))
    }

    @Test fun `gives nothing when a file is missing`() {
        assertNull(sharedOut(cache(), "abc-1", listOf("justus-a.jpg", "justus-z.jpg")))
    }

    @Test fun `gives jpeg for all jpg and jpeg`() {
        assertEquals("image/jpeg", sharedOutType(listOf("justus-a.jpg", "justus-b.jpeg")))
    }

    @Test fun `gives image for mixed images`() {
        assertEquals("image/*", sharedOutType(listOf("justus-a.jpg", "justus-b.png", "justus-c.heic")))
        assertEquals("image/*", sharedOutType(listOf("justus-a.gif", "justus-b.avif", "justus-c.dng")))
    }

    @Test fun `gives mp4 for all mp4`() {
        assertEquals("video/mp4", sharedOutType(listOf("justus-a.mp4", "justus-b.mp4")))
    }

    @Test fun `gives any type for mixed or unknown files`() {
        assertEquals("*/*", sharedOutType(listOf("justus-a.jpg", "justus-c.mp4")))
        assertEquals("*/*", sharedOutType(listOf("justus-a.txt")))
        assertEquals("*/*", sharedOutType(listOf("justus-a.bin")))
        assertEquals("*/*", sharedOutType(listOf("justus-a.jpg", "justus-b.bin")))
        assertEquals("*/*", sharedOutType(emptyList()))
    }
}
