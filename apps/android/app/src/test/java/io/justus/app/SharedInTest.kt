package io.justus.app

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
    private val writeBytes: (SharedIn.Source, File, Long) -> Long? = { _, f, _ -> f.writeText("x"); 1L }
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
        val staged = SharedIn.stage(root, "id1", "t", listOf(src(0), src(1, "image/png")), writeBytes, copied)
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
    fun stageKeepsTheFirst50() {
        val root = tempDir()
        val staged = SharedIn.stage(root, "id", "t", (0 until 51).map { src(it) }, writeBytes, copied)
        assertEquals(50, staged?.items)
        assertEquals(1, staged?.dropped)
        assertEquals(51, File(root, "id").list()!!.size)
    }

    @Test
    fun stageLeavesOutAnImageWithoutItsCopyAndDeletesIt() {
        val root = tempDir()
        val made: (File, File) -> SharedCopies.Copies? = { f, dir ->
            if (f.extension == "jpeg") null else SharedCopies.Copies(File(dir, "d.jpg"), File(dir, "t.jpg"), null)
        }
        val staged = SharedIn.stage(root, "id", "t", listOf(src(0), src(1, "image/png")), writeBytes, made)
        assertEquals(SharedIn.Staged("id", 1, 1), staged)
        assertEquals(listOf("0.png", "batch.json"), File(root, "id").list()!!.sorted())
        assertFalse(File(root, "id/0.jpeg").exists())
    }

    @Test
    fun stageDropsACopyFailureAnAnUnsupportedTypeAndAnOversizedFile() {
        val root = tempDir()
        val sources = listOf(src(0), src(1, "image/svg+xml"), src(2), src(3))
        val copy: (SharedIn.Source, File, Long) -> Long? = { s, f, _ ->
            f.writeText("x")
            when (s.uri) {
                "content://x/0" -> null
                "content://x/2" -> SharedIn.MAX_BYTES + 1
                else -> 1L
            }
        }
        val staged = SharedIn.stage(root, "id", "t", sources, copy, copied)
        assertEquals(SharedIn.Staged("id", 1, 3), staged)
        assertEquals(listOf("0.jpeg", "batch.json"), File(root, "id").list()!!.sorted())
    }

    @Test
    fun stageRemovesAFailedCopyWhenItIsTheLast() {
        val root = tempDir()
        val copy: (SharedIn.Source, File, Long) -> Long? = { s, f, _ ->
            f.writeText("x")
            if (s.uri == "content://x/1") SharedIn.MAX_BYTES + 1 else 1L
        }
        SharedIn.stage(root, "id", "t", listOf(src(0), src(1, "image/png")), copy, copied)
        assertEquals(listOf("0.jpeg", "batch.json"), File(root, "id").list()!!.sorted())
    }

    @Test
    fun stageWithNothingUsableLeavesNoDir() {
        val root = tempDir()
        assertNull(SharedIn.stage(root, "id", "t", listOf(src(0)), { _, _, _ -> null }, noCopies))
        assertEquals(0, root.list()!!.size)
    }

    @Test
    fun stageRecordsTheCopies() {
        val root = tempDir()
        val make: (File, File) -> SharedCopies.Copies? = { _, dir ->
            SharedCopies.Copies(File(dir, "copy-0-display.jpg"), File(dir, "copy-0-thumb.jpg"), "2026-08-01T12:00:00")
        }
        assertNotNull(SharedIn.stage(root, "id", "t", listOf(src(0)), writeBytes, make))
        assertTrue(
            File(root, "id/batch.json").readText().contains(
                "\"display\":\"copy-0-display.jpg\",\"thumb\":\"copy-0-thumb.jpg\",\"takenAt\":\"2026-08-01T12:00:00\"",
            ),
        )
    }

    private val videoLimits = SharedIn.VideoShareLimits(maxItems = 2, maxBytes = 100L * 1024 * 1024)
    private val mb60 = 60L * 1024 * 1024
    private fun vid(i: Int, mime: String = "video/mp4") = SharedIn.Source("content://x/v$i", mime, "v$i.mp4")

    @Test
    fun extForVideoMime() {
        assertEquals("mp4", SharedIn.extForVideoMime("video/mp4"))
        assertEquals("mov", SharedIn.extForVideoMime("video/quicktime"))
        assertEquals("webm", SharedIn.extForVideoMime("VIDEO/WEBM"))
        assertEquals("3gp", SharedIn.extForVideoMime("video/3gpp"))
        assertEquals("mkv", SharedIn.extForVideoMime("video/x-matroska"))
        assertNull(SharedIn.extForVideoMime("video/avi"))
        assertNull(SharedIn.extForVideoMime("image/jpeg"))
    }

    @Test
    fun videosAreDroppedWhenLimitsAreNull() {
        val root = tempDir()
        assertNull(SharedIn.stage(root, "id", "t", listOf(vid(0)), writeBytes, noCopies))
        assertEquals(0, root.list()!!.size)
    }

    @Test
    fun videoOf60MbIsAllowedUnderVideoLimits() {
        val root = tempDir()
        var seenCap = 0L
        val copy: (SharedIn.Source, File, Long) -> Long? = { _, f, cap ->
            seenCap = cap
            f.writeText("x")
            mb60
        }
        val staged = SharedIn.stage(root, "id", "t", listOf(vid(0)), copy, noCopies, videoLimits)
        assertEquals(SharedIn.Staged("id", 1, 0), staged)
        assertEquals(videoLimits.maxBytes, seenCap)
        assertEquals(listOf("0.mp4", "batch.json"), File(root, "id").list()!!.sorted())
        assertTrue(File(root, "id/batch.json").readText().contains("{\"file\":\"0.mp4\",\"name\":\"v0.mp4\"}"))
    }

    @Test
    fun videoOverTheVideoCapIsDroppedAndRemoved() {
        val root = tempDir()
        val limits = SharedIn.VideoShareLimits(maxItems = 2, maxBytes = mb60)
        val copy: (SharedIn.Source, File, Long) -> Long? = { _, f, _ ->
            f.writeText("x")
            mb60 + 1
        }
        assertNull(SharedIn.stage(root, "id", "t", listOf(vid(0)), copy, noCopies, limits))
        assertEquals(0, root.list()!!.size)
    }

    @Test
    fun videoCountIsCappedByMaxItems() {
        val root = tempDir()
        val limits = SharedIn.VideoShareLimits(maxItems = 1, maxBytes = videoLimits.maxBytes)
        val staged = SharedIn.stage(root, "id", "t", listOf(vid(0), vid(1, "video/webm")), writeBytes, noCopies, limits)
        assertEquals(SharedIn.Staged("id", 1, 1), staged)
    }

    @Test
    fun photoCapIsUnchangedInAMixedBatch() {
        val root = tempDir()
        val caps = mutableListOf<Pair<String, Long>>()
        val copy: (SharedIn.Source, File, Long) -> Long? = { s, f, cap ->
            caps.add(s.uri to cap)
            f.writeText("x")
            when (s.uri) {
                "content://x/p2" -> SharedIn.MAX_BYTES + 1
                "content://x/v0" -> mb60
                else -> 1L
            }
        }
        val sources = listOf(
            SharedIn.Source("content://x/p0", "image/jpeg", "p0.jpg"),
            vid(0),
            SharedIn.Source("content://x/p2", "image/png", "p2.png"),
            SharedIn.Source("content://x/p3", "image/png", "p3.png"),
        )
        val staged = SharedIn.stage(root, "id", "t", sources, copy, copied, videoLimits)
        assertEquals(SharedIn.Staged("id", 3, 1), staged)
        assertEquals(listOf("0.jpeg", "1.mp4", "2.png", "batch.json"), File(root, "id").list()!!.sorted())
        assertEquals(
            listOf(
                "content://x/p0" to SharedIn.MAX_BYTES,
                "content://x/v0" to videoLimits.maxBytes,
                "content://x/p2" to SharedIn.MAX_BYTES,
                "content://x/p3" to SharedIn.MAX_BYTES,
            ),
            caps,
        )
    }

    @Test
    fun copiesAreNotMadeForVideos() {
        val root = tempDir()
        var makeCalls = 0
        val make: (File, File) -> SharedCopies.Copies? = { _, dir ->
            makeCalls++
            SharedCopies.Copies(File(dir, "copy-0-display.jpg"), File(dir, "copy-0-thumb.jpg"), null)
        }
        val sources = listOf(src(0), vid(0))
        assertNotNull(SharedIn.stage(root, "id", "t", sources, writeBytes, make, videoLimits))
        assertEquals(1, makeCalls)
        assertTrue(File(root, "id/batch.json").readText().contains("{\"file\":\"1.mp4\",\"name\":\"v0.mp4\"}"))
    }
}
