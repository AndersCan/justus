package io.justus.app.video

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.MediaStore
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.justus.app.MainActivity
import io.justus.app.SharedIn
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class SharedVideoTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val app = inst.targetContext
    private val inbox = File(app.cacheDir, "bare-cache/${SharedIn.DIR}")

    // One launch only: a second launch of the activity in the same process crashes in native code.
    @Test
    fun aSharedVideoWaitsInTheInboxUntilThePhoneTakesIt() {
        inbox.deleteRecursively()
        val video = galleryVideo("video/big-4k.mp4")
        val share = Intent(app, MainActivity::class.java)
            .setAction(Intent.ACTION_SEND)
            .setType("video/mp4")
            .putExtra(Intent.EXTRA_STREAM, video)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            ActivityScenario.launch<MainActivity>(share).use {
                val batch = waitForBatch()
                val waiting = sharedVideos(inbox, listOf(batch.name)).single()
                assertEquals(null, waiting.error)
                assertTrue(waiting.file.length() > 0)

                val files = VideoFiles(File(app.cacheDir, "shared-video-test"))
                val staged = files.create()
                val sha = files.moveIn(waiting.file, staged.source)
                val facts = VideoProbe.read(staged.source, staged.id, waiting.name.orEmpty(), sha)
                assertTrue(facts.durationMs > 0)
                assertFalse(waiting.file.exists())
                assertEquals(0, sharedVideos(inbox, listOf(batch.name)).size)
                files.clear()
            }
        } finally {
            app.contentResolver.delete(video, null, null)
            inbox.deleteRecursively()
        }
    }

    private fun galleryVideo(asset: String): Uri {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, "waves.mp4")
            put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
        }
        val uri = app.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)!!
        app.contentResolver.openOutputStream(uri)!!.use { out -> inst.context.assets.open(asset).use { it.copyTo(out) } }
        return uri
    }

    private fun waitForBatch(): File {
        val deadline = SystemClock.elapsedRealtime() + 60_000
        while (SystemClock.elapsedRealtime() < deadline) {
            inbox.listFiles { f -> !f.name.startsWith(".") }?.firstOrNull()?.let { return it }
            SystemClock.sleep(200)
        }
        throw AssertionError("the shared video never reached the inbox")
    }
}
