package io.justus.app.video

import android.app.Activity
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.os.SystemClock
import android.view.View
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import io.justus.app.MainActivity
import io.justus.app.R
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.concurrent.atomic.AtomicReference

@RunWith(AndroidJUnit4::class)
class FullscreenVideoTest {
    private class Counting : WebChromeClient.CustomViewCallback {
        var hidden = 0
        override fun onCustomViewHidden() {
            hidden++
        }
    }

    // One test for all, because one process can start only one worklet: a
    // second launch of the activity in the same process crashes in native code.
    @Test
    fun turningBackAndReloading() {
        ActivityScenario.launch(MainActivity::class.java).use { scenario ->
            assertTurningKeepsTheActivity(scenario)
            scenario.onActivity { activity ->
                val web = activity.findViewById<WebView>(R.id.webview)
                val chrome = web.webChromeClient as FullscreenVideo
                val v1 = View(activity)
                val cb1 = Counting()
                chrome.onShowCustomView(v1, cb1)
                assertTrue(chrome.showing)
                assertNotNull(v1.parent)
                assertEquals(View.VISIBLE, v1.visibility)

                val v2 = View(activity)
                val cb2 = Counting()
                chrome.onShowCustomView(v2, cb2)
                assertEquals(1, cb2.hidden)
                assertNull(v2.parent)
                assertEquals(0, cb1.hidden)
                assertTrue(chrome.showing)

                activity.onBackPressedDispatcher.onBackPressed()
                assertFalse(chrome.showing)
                assertNull(v1.parent)
                assertEquals(1, cb1.hidden)
                assertEquals(1, cb2.hidden)
                assertFalse(activity.isFinishing)
            }
            assertReloadClearsStagedVideos(scenario)
        }
    }

    private fun assertReloadClearsStagedVideos(scenario: ActivityScenario<MainActivity>) {
        waitFor(scenario, 90_000, "the page never loaded") {
            val web = it.findViewById<WebView>(R.id.webview)
            web.url.orEmpty().startsWith("http://127.0.0.1") && web.progress == 100
        }
        val staged = AtomicReference<Staged>()
        scenario.onActivity {
            staged.set(VideoFiles(File(it.filesDir, "video-staging")).create())
            staged.get().source.writeText("left over")
            it.findViewById<WebView>(R.id.webview).reload()
        }
        waitFor(scenario, 20_000, "the reload left staged files") { !staged.get().dir.exists() }
    }

    private fun waitFor(
        scenario: ActivityScenario<MainActivity>,
        ms: Long,
        message: String,
        done: (MainActivity) -> Boolean,
    ) {
        val deadline = SystemClock.elapsedRealtime() + ms
        var ok = false
        while (!ok && SystemClock.elapsedRealtime() < deadline) {
            SystemClock.sleep(200)
            scenario.onActivity { ok = done(it) }
        }
        assertTrue(message, ok)
    }

    private fun assertTurningKeepsTheActivity(scenario: ActivityScenario<MainActivity>) {
        val before = AtomicReference<Activity>()
        scenario.onActivity {
            before.set(it)
            it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        waitFor(scenario, 10_000, "the screen never turned") {
            it.resources.configuration.orientation == Configuration.ORIENTATION_LANDSCAPE
        }
        scenario.onActivity { assertSame(before.get(), it) }
    }
}
