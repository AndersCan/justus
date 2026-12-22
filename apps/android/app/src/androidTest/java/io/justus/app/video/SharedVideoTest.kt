package io.justus.app.video

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.MediaStore
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import io.justus.app.MainActivity
import io.justus.app.R
import io.justus.app.SharedIn
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.io.OutputStream
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicReference

@RunWith(AndroidJUnit4::class)
class SharedVideoTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val app = inst.targetContext
    private val inbox = File(app.cacheDir, "bare-cache/${SharedIn.DIR}")
    private val staging = File(app.filesDir, "video-staging")

    // One launch only: a second launch of the activity in the same process crashes in native code.
    @Test
    fun aSharedVideoLargerThanAnUploadLandsInTheChosenAlbum() {
        inbox.deleteRecursively()
        val video = galleryVideo("video/big-4k.mp4")
        val share = Intent(app, MainActivity::class.java)
            .setAction(Intent.ACTION_SEND)
            .setType("video/mp4")
            .putExtra(Intent.EXTRA_STREAM, video)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        try {
            ActivityScenario.launch<MainActivity>(share).use { scenario ->
                waitFor("the shared video never reached the inbox") { if (batches().isEmpty()) "no batch" else DONE }
                val waiting = sharedVideos(inbox, listOf(batches().single().name)).single()
                assertEquals(null, waiting.error)
                assertTrue(waiting.file.length() > PADDING_BYTES)

                waitFor("no album was chosen") { scenario.run(CHOOSE_ALBUM) }
                waitFor("the video did not land") { scenario.run(FIND_VIDEO) }
                waitFor("files were left behind") {
                    val left = batches() + staging.listFiles().orEmpty()
                    if (left.isEmpty()) DONE else left.joinToString()
                }
            }
        } finally {
            app.contentResolver.delete(video, null, null)
            inbox.deleteRecursively()
        }
    }

    private fun batches(): List<File> = inbox.listFiles { f -> !f.name.startsWith(".") }.orEmpty().toList()

    /** The clip with empty space behind it, so it is over the 250 MB an upload may have. */
    private fun galleryVideo(asset: String): Uri {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, "waves.mp4")
            put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
        }
        val uri = app.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)!!
        app.contentResolver.openOutputStream(uri)!!.use { out ->
            inst.context.assets.open(asset).use { it.copyTo(out) }
            writeFreeBox(out)
        }
        return uri
    }

    /** Players skip a `free` box: its length, its name, then anything. */
    private fun writeFreeBox(out: OutputStream) {
        val chunk = ByteArray(1_000_000)
        out.write(ByteBuffer.allocate(4).putInt(8 + PADDING_BYTES).array())
        out.write("free".toByteArray())
        repeat(PADDING_BYTES / chunk.size) { out.write(chunk) }
    }

    /** Runs [step] until it answers [DONE]; the last other answer is in the failure. */
    private fun waitFor(message: String, step: () -> String) {
        val deadline = SystemClock.elapsedRealtime() + 60_000
        var last = step()
        while (last != DONE) {
            if (SystemClock.elapsedRealtime() > deadline) throw AssertionError("$message: $last")
            SystemClock.sleep(300)
            last = step()
        }
    }

    /** What [script] answers in the page; "no answer" while there is no page yet. */
    private fun ActivityScenario<MainActivity>.run(script: String): String {
        val answer = AtomicReference("no answer")
        onActivity { activity ->
            activity.findViewById<WebView>(R.id.webview).evaluateJavascript(script) { answer.set(it.trim('"')) }
        }
        SystemClock.sleep(200)
        return answer.get()
    }

    private companion object {
        const val DONE = "done"
        const val PADDING_BYTES = 251_000_000

        /** One step per call: through the first screens to a first album, then the row of the share sheet. */
        const val CHOOSE_ALBUM = """
            (() => {
              const press = (name) => {
                const found = [...document.querySelectorAll('button, wa-button')]
                  .filter((el) => el.offsetParent)
                  .find((el) => name.test((el.getAttribute('aria-label') || el.textContent).trim()));
                found?.click();
                return Boolean(found);
              };
              // The answer to the tap itself can come too late to be read, so the page remembers it.
              window.albumChosen ||= press(/^Add 1 video to ./);
              if (window.albumChosen) return 'done';
              if (press(/^(Agree|Skip)${'$'}/)) return 'first screens';
              const field = [...document.querySelectorAll('input')].find((el) => el.offsetParent);
              if (location.pathname === '/welcome' && field?.form) {
                field.value = 'Summer';
                field.dispatchEvent(new Event('input', { bubbles: true }));
                field.form.requestSubmit();
                return 'typed';
              }
              return location.pathname + ' ' + document.body.innerText.slice(0, 300);
            })()
        """

        const val FIND_VIDEO = """
            document.querySelector('[aria-label^="View video "]')
              ? 'done' : document.body.innerText.slice(0, 300)
        """
    }
}
