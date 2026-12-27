package io.justus.app

import io.justus.app.video.VideoError
import java.io.File
import java.nio.file.Files
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SharedInTest {
    private val fixture = File("../../../packages/core/fixtures/shared-in-batch.v1.json")
    private fun tempDir(): File = Files.createTempDirectory("shared-in").toFile()
    private fun src(i: Int, mime: String? = "image/jpeg") = SharedIn.Source("content://x/$i", mime, "p$i.jpg")
    private val writeBytes: (SharedIn.Source, File) -> Long? = { _, f -> f.writeText("x"); 1L }
    private val writeVideo: (SharedIn.Source, File) -> VideoError? = { _, f -> f.writeText("x"); null }
    private val noCopies: (File, File) -> SharedCopies.Copies? = { _, _ -> null }
    private val copied: (File, File) -> SharedCopies.Copies? = { original, dir ->
        SharedCopies.Copies(File(dir, "${original.name}-d.jpg"), File(dir, "${original.name}-t.jpg"), null)
    }

    @Test
    fun manifestJsonEqualsTheFixture() {
        val text = SharedIn.manifestJson(
            "6f1c2a9e-3b7d-4c55-9a10-2f8e4d7b0c11",
            "2026-11-17T21:30:00.000Z",
            listOf(
                SharedIn.Item("0.jpeg", "Beach.jpg", "copy-0-display.jpg", "copy-0-thumb.jpg", "2026-08-01T12:00:00+02:00"),
                SharedIn.Item("1.png", "Map.png", null, null, null),
            ),
        )
        assertEquals(fixture.readText().trim(), text)
    }

    @Test
    fun manifestJsonEscapes() {
        val text = SharedIn.manifestJson("a", "b", listOf(SharedIn.Item("0.png", "a\"b\u0001", null, null, null)))
        assertTrue(text.contains("\"name\":\"a\\\"b\\u0001\""))
    }

    @Test
    fun acceptedSourceOnlyTakesOtherAppsContent() {
        val own = "io.justus.app.fileprovider"
        assertFalse(SharedIn.acceptedSource("file", null, own))
        assertFalse(SharedIn.acceptedSource("content", own, own))
        assertFalse(SharedIn.acceptedSource("content", null, own))
        assertFalse(SharedIn.acceptedSource(null, "media", own))
        assertTrue(SharedIn.acceptedSource("content", "media", own))
    }

    @Test
    fun acceptedSourceRefusesOwnProviderBehindAUserId() {
        // ContentResolver strips "<userId>@" and opens the provider for that user,
        // so content://0@<own>/... reaches Justus's own FileProvider.
        val own = "io.justus.app.fileprovider"
        assertFalse(SharedIn.acceptedSource("content", "0@$own", own))
    }

    @Test
    fun receivedAtAlwaysHasMilliseconds() {
        assertEquals("2025-11-17T21:30:00.000Z", SharedIn.receivedAt(java.time.Instant.ofEpochMilli(1763415000000L)))
        assertEquals("2025-11-17T21:30:00.500Z", SharedIn.receivedAt(java.time.Instant.ofEpochSecond(1763415000L, 500_123_456L)))
    }

    @Test
    fun extForMime() {
        assertEquals("jpeg", SharedIn.extForMime("image/jpeg"))
        assertEquals("heic", SharedIn.extForMime("image/heif"))
        assertEquals("jpeg", SharedIn.extForMime("image/jpg"))
        assertEquals("png", SharedIn.extForMime("IMAGE/PNG"))
        assertEquals("gif", SharedIn.extForMime("image/gif"))
        assertEquals("webp", SharedIn.extForMime("image/webp"))
        assertEquals("heic", SharedIn.extForMime("image/heic"))
        assertNull(SharedIn.extForMime("image/svg+xml"))
        assertNull(SharedIn.extForMime(null))
    }

    @Test
    fun cleanName() {
        assertEquals("..a.jpg", SharedIn.cleanName("../a\u0000.jpg"))
        assertEquals("ab", SharedIn.cleanName("a\\b"))
        assertNull(SharedIn.cleanName("/\u0000"))
        assertNull(SharedIn.cleanName(null))
        assertEquals(255, SharedIn.cleanName("a".repeat(300))?.length)
    }

    @Test
    fun stageWritesTheBatchAndManifestLast() {
        val root = tempDir()
        val staged = SharedIn.stage(root, "id1", "t", listOf(src(0), src(1, "image/png")), writeBytes, copied, writeVideo)
        assertEquals(SharedIn.Staged("id1", 2, 0), staged)
        val dir = File(root, "id1")
        assertEquals(listOf("0.jpeg", "1.png", "batch.json"), dir.list()!!.sorted())
        assertFalse(File(root, ".tmp-id1").exists())
        assertEquals(
            "{\"version\":1,\"id\":\"id1\",\"receivedAt\":\"t\",\"items\":[{\"file\":\"0.jpeg\",\"name\":\"p0.jpg\",\"display\":\"0.jpeg-d.jpg\",\"thumb\":\"0.jpeg-t.jpg\"},{\"file\":\"1.png\",\"name\":\"p1.jpg\",\"display\":\"1.png-d.jpg\",\"thumb\":\"1.png-t.jpg\"}]}",
            File(dir, "batch.json").readText(),
        )
    }

    @Test
    fun stageKeepsTheFirst200() {
        val root = tempDir()
        val staged = SharedIn.stage(root, "id", "t", (0 until 201).map { src(it) }, writeBytes, copied, writeVideo)
        assertEquals(200, staged?.items)
        assertEquals(1, staged?.dropped)
        assertEquals(201, File(root, "id").list()!!.size)
        val text = File(root, "id/batch.json").readText()
        assertTrue(text, text.endsWith("],\"leftOut\":1}"))
    }

    @Test
    fun aFileThatCouldNotBeCopiedIsNotPastTheLimit() {
        val root = tempDir()
        SharedIn.stage(root, "id", "t", listOf(src(0), src(1, "image/svg+xml")), writeBytes, copied, writeVideo)
        val text = File(root, "id/batch.json").readText()
        assertTrue(text, text.endsWith("],\"skipped\":1}"))
    }

    @Test
    fun aShareWithBothCountsEachFileOnce() {
        val root = tempDir()
        val sources = listOf(src(0, "image/svg+xml")) + (1 until 202).map { src(it) }
        val staged = SharedIn.stage(root, "id", "t", sources, writeBytes, copied, writeVideo)
        assertEquals(SharedIn.Staged("id", 199, 3), staged)
        val text = File(root, "id/batch.json").readText()
        assertTrue(text, text.endsWith("],\"skipped\":1,\"leftOut\":2}"))
    }

    @Test
    fun stageLeavesOutAnImageWithoutItsCopyAndDeletesIt() {
        val root = tempDir()
        val made: (File, File) -> SharedCopies.Copies? = { f, dir ->
            if (f.extension == "jpeg") null else SharedCopies.Copies(File(dir, "d.jpg"), File(dir, "t.jpg"), null)
        }
        val staged = SharedIn.stage(root, "id", "t", listOf(src(0), src(1, "image/png")), writeBytes, made, writeVideo)
        assertEquals(SharedIn.Staged("id", 1, 1), staged)
        assertEquals(listOf("0.png", "batch.json"), File(root, "id").list()!!.sorted())
        assertFalse(File(root, "id/0.jpeg").exists())
    }

    @Test
    fun stageDropsACopyFailureAnAnUnsupportedTypeAndAnOversizedFile() {
        val root = tempDir()
        val sources = listOf(src(0), src(1, "image/svg+xml"), src(2), src(3))
        val copy: (SharedIn.Source, File) -> Long? = { s, f ->
            f.writeText("x")
            when (s.uri) {
                "content://x/0" -> null
                "content://x/2" -> SharedIn.MAX_BYTES + 1
                else -> 1L
            }
        }
        val staged = SharedIn.stage(root, "id", "t", sources, copy, copied, writeVideo)
        assertEquals(SharedIn.Staged("id", 1, 3), staged)
        assertEquals(listOf("0.jpeg", "batch.json"), File(root, "id").list()!!.sorted())
    }

    @Test
    fun stageRemovesAFailedCopyWhenItIsTheLast() {
        val root = tempDir()
        val copy: (SharedIn.Source, File) -> Long? = { s, f ->
            f.writeText("x")
            if (s.uri == "content://x/1") SharedIn.MAX_BYTES + 1 else 1L
        }
        SharedIn.stage(root, "id", "t", listOf(src(0), src(1, "image/png")), copy, copied, writeVideo)
        assertEquals(listOf("0.jpeg", "batch.json"), File(root, "id").list()!!.sorted())
    }

    @Test
    fun stageWithNothingUsableLeavesNoDir() {
        val root = tempDir()
        assertNull(SharedIn.stage(root, "id", "t", listOf(src(0)), { _, _ -> null }, noCopies, writeVideo))
        assertEquals(0, root.list()!!.size)
    }

    @Test
    fun stageRecordsTheCopies() {
        val root = tempDir()
        val make: (File, File) -> SharedCopies.Copies? = { _, dir ->
            SharedCopies.Copies(File(dir, "copy-0-display.jpg"), File(dir, "copy-0-thumb.jpg"), "2026-08-01T12:00:00")
        }
        assertNotNull(SharedIn.stage(root, "id", "t", listOf(src(0)), writeBytes, make, writeVideo))
        assertTrue(
            File(root, "id/batch.json").readText().contains(
                "\"display\":\"copy-0-display.jpg\",\"thumb\":\"copy-0-thumb.jpg\",\"takenAt\":\"2026-08-01T12:00:00\"",
            ),
        )
    }

    private fun vid(i: Int, mime: String = "video/mp4") = SharedIn.Source("content://x/v$i", mime, "v$i.mp4")

    @Test
    fun aVideoGoesThroughItsOwnCopyWithNoCap() {
        val root = tempDir()
        val noPhoto: (SharedIn.Source, File) -> Long? = { _, _ -> error("a video is not copied as a photo") }
        val staged = SharedIn.stage(root, "id", "t", listOf(vid(0)), noPhoto, noCopies, writeVideo)
        assertEquals(SharedIn.Staged("id", 1, 0), staged)
        assertEquals(listOf("0.video", "batch.json"), File(root, "id").list()!!.sorted())
        assertTrue(File(root, "id/batch.json").readText().contains("{\"file\":\"0.video\",\"name\":\"v0.mp4\"}"))
    }

    @Test
    fun aVideoThatCannotBeCopiedStaysAsAnEmptyFileWithItsReason() {
        val root = tempDir()
        val refuse: (SharedIn.Source, File) -> VideoError? = { s, f ->
            f.writeText("part")
            if (s.uri == "content://x/v0") VideoError.NO_SPACE else VideoError.UNREADABLE
        }
        SharedIn.stage(root, "id", "t", listOf(vid(0), vid(1)), writeBytes, noCopies, refuse)
        val text = File(root, "id/batch.json").readText()
        listOf("no-space", "unreadable").forEachIndexed { i, code ->
            assertTrue(text, text.contains("{\"file\":\"$i.video\",\"name\":\"v$i.mp4\",\"error\":\"$code\"}"))
            assertEquals(0L, File(root, "id/$i.video").length())
        }
    }

    @Test
    fun photosAndVideosShareOneLimit() {
        val root = tempDir()
        val videos = SharedIn.stage(root, "a", "t", List(201) { vid(it) }, writeBytes, noCopies, writeVideo)
        assertEquals(SharedIn.Staged("a", 200, 1), videos)
        val mixed = SharedIn.stage(root, "b", "t", List(105) { vid(it) } + List(105) { src(it) }, writeBytes, copied, writeVideo)
        assertEquals(SharedIn.Staged("b", 200, 10), mixed)
    }

    @Test
    fun aPhotoOverTheCapBesideAVideoIsLeftOutAndTheNextTakesItsNumber() {
        val root = tempDir()
        val copy: (SharedIn.Source, File) -> Long? = { s, f ->
            f.writeText(s.uri)
            if (s.uri == "content://x/1") SharedIn.MAX_BYTES + 1 else 1L
        }
        val sources = listOf(src(0), vid(0), src(1, "image/png"), src(2, "image/png"), vid(1))
        val staged = SharedIn.stage(root, "id", "t", sources, copy, copied, writeVideo)
        assertEquals(SharedIn.Staged("id", 4, 1), staged)
        assertEquals(listOf("0.jpeg", "1.video", "2.png", "3.video", "batch.json"), File(root, "id").list()!!.sorted())
        assertEquals("content://x/2", File(root, "id/2.png").readText())
        val text = File(root, "id/batch.json").readText()
        assertTrue(text, text.contains("{\"file\":\"2.png\",\"name\":\"p2.jpg\""))
        assertTrue(text, text.endsWith("],\"skipped\":1}"))
    }

    @Test
    fun aShareThatLeftNothingCountsItsVideosApart() {
        val videos = listOf(vid(0), vid(1, "VIDEO/quicktime"))
        assertEquals(SharedIn.NotAdded(photos = 0, videos = 2), SharedIn.notAdded(2, videos))
        // One of the four was never opened.
        assertEquals(SharedIn.NotAdded(photos = 2, videos = 2), SharedIn.notAdded(4, videos + src(0, null)))
    }

    @Test
    fun aBatchThatCannotBeWrittenLeavesNothingAndDoesNotThrow() {
        val root = tempDir()
        val losesTheFolder: (SharedIn.Source, File) -> VideoError? = { _, f ->
            f.parentFile!!.deleteRecursively()
            null
        }
        assertNull(SharedIn.stage(root, "id", "t", listOf(vid(0)), writeBytes, noCopies, losesTheFolder))
        assertEquals(0, root.list()!!.size)
    }

    @Test
    fun onlyUnfinishedCopiesAreRemovedAtStart() {
        val root = tempDir()
        SharedIn.stage(root, "id", "t", listOf(vid(0)), writeBytes, noCopies, writeVideo)
        File(root, ".tmp-killed").mkdirs()
        File(root, ".tmp-killed/0.video").writeText("part")
        SharedIn.removeUnfinished(root)
        assertEquals(listOf("id"), root.list()!!.toList())
    }

    @Test
    fun copiesAreNotMadeForVideos() {
        val root = tempDir()
        var makeCalls = 0
        val make: (File, File) -> SharedCopies.Copies? = { _, dir ->
            makeCalls++
            SharedCopies.Copies(File(dir, "copy-0-display.jpg"), File(dir, "copy-0-thumb.jpg"), null)
        }
        assertNotNull(SharedIn.stage(root, "id", "t", listOf(src(0), vid(0)), writeBytes, make, writeVideo))
        assertEquals(1, makeCalls)
        assertTrue(File(root, "id/batch.json").readText().contains("{\"file\":\"1.video\",\"name\":\"v0.mp4\"}"))
    }
}
