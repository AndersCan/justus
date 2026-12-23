package io.justus.app.video

import android.content.ContentValues
import android.provider.MediaStore
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

@RunWith(AndroidJUnit4::class)
class OutsideVideoLengthTest {
    private val inst = InstrumentationRegistry.getInstrumentation()
    private val app = inst.targetContext

    @Test
    fun aVideoInTheGalleryThatIsTooLongIsRefusedWithoutACopy() {
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, "length.mp4")
            put(MediaStore.MediaColumns.MIME_TYPE, "video/mp4")
        }
        val uri = app.contentResolver.insert(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, values)!!
        val dest = File(app.cacheDir, "length-copy")
        try {
            app.contentResolver.openOutputStream(uri)!!.use { out ->
                inst.context.assets.open("video/corners-0.mp4").use { it.copyTo(out) }
            }
            val video = app.contentResolver.outsideVideo(uri)
            val length = video.lengthMs()
            assertTrue("$length ms", length in 1900L..2200L)
            val refusal = try {
                VideoFiles(app.cacheDir).copyFrom(video, dest, { false }, maxLengthMs = 500)
                null
            } catch (e: VideoFailure) {
                e.error
            }
            assertEquals(VideoError.TOO_LONG, refusal)
            assertFalse(dest.exists())
        } finally {
            dest.delete()
            app.contentResolver.delete(uri, null, null)
        }
    }
}
