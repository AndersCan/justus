package io.justus.app.video

import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.MediaStore
import android.util.Log
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import io.justus.app.MainActivity
import io.justus.app.R
import io.justus.app.SharedIn
import org.json.JSONObject
import org.json.JSONTokener
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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
    fun aLargeSharedVideoLandsInTheChosenAlbumAndPlays() {
        inbox.deleteRecursively()
        val video = galleryVideo("video/long.mp4")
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
                waitFor("the video did not land", seconds = 240) { scenario.run(FIND_VIDEO) }
                waitFor("files were left behind") {
                    val left = batches() + staging.listFiles().orEmpty()
                    if (left.isEmpty()) DONE else left.joinToString()
                }
                assertPlaysAndJumps(scenario.playVideo())
            }
        } finally {
            app.contentResolver.delete(video, null, null)
            inbox.deleteRecursively()
        }
    }

    /** Plays the album's video in the app's own page and jumps ahead; answers what the page saw. */
    private fun ActivityScenario<MainActivity>.playVideo(): JSONObject {
        run(inst.context.assets.open("play-video.js").bufferedReader().use { it.readText() })
        var facts = ""
        waitFor("the video did not play") {
            val answer = run("videoCheck.step()")
            if (answer.startsWith("press ")) {
                val (x, y) = answer.removePrefix("press ").split(" ").map { it.toFloat() }
                touch(x, y)
            }
            facts = answer.removePrefix("$DONE ")
            if (facts == answer) answer else DONE
        }
        Log.i("JUSTUS_ANDROID", "VIDEO PLAYS $facts")
        return JSONObject(facts)
    }

    private fun assertPlaysAndJumps(facts: JSONObject) {
        assertEquals(1280, facts.getInt("width"))
        assertEquals(720, facts.getInt("height"))
        assertTrue("$facts", facts.getInt("colours") > 8)
        assertEquals("$facts", "heard", facts.getString("sound"))
        assertEquals("206 1000", facts.getString("part"))
        // The jump went to a part that the page had not fetched yet.
        assertFalse("$facts", facts.getBoolean("wasBuffered"))
    }

    /** A real touch at a place in the page: the web view starts sound only after one. */
    private fun ActivityScenario<MainActivity>.touch(x: Float, y: Float) {
        val corner = IntArray(2)
        var density = 1f
        onActivity { activity ->
            activity.findViewById<WebView>(R.id.webview).getLocationOnScreen(corner)
            density = activity.resources.displayMetrics.density
        }
        UiDevice.getInstance(inst).click(corner[0] + (x * density).toInt(), corner[1] + (y * density).toInt())
        // Long enough for the page to change, so the same button is not pressed twice.
        SystemClock.sleep(1_000)
    }

    private fun batches(): List<File> = inbox.listFiles { f -> !f.name.startsWith(".") }.orEmpty().toList()

    /** The clip with empty space behind it, so the file is over 250 MB and the copy has real work to do. */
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
    private fun waitFor(message: String, seconds: Int = 60, step: () -> String) {
        val deadline = SystemClock.elapsedRealtime() + seconds * 1_000L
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
            activity.findViewById<WebView>(R.id.webview).evaluateJavascript(script) {
                answer.set(JSONTokener(it).nextValue().toString())
            }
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
