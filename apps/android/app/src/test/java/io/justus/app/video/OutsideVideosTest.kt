package io.justus.app.video

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.FileNotFoundException
import java.io.IOException

class OutsideVideosTest {
    @Test
    fun aVideoThatDoesNotComeFromAnOnlineLibraryIsNamed() {
        val causes = listOf(FileNotFoundException(), IOException(), VideoFailure(VideoError.UNREADABLE, "read"))
        for (cause in causes) assertEquals(VideoError.NOT_DOWNLOADED, copyFailure(cause, storedOnline = true).error)
    }

    @Test
    fun aVideoThePhoneDoesNotHandOverIsNamed() {
        assertEquals(VideoError.NO_ACCESS, copyFailure(SecurityException(), storedOnline = false).error)
        assertEquals(VideoError.NO_ACCESS, copyFailure(FileNotFoundException(), storedOnline = false).error)
        assertEquals(VideoError.UNREADABLE, copyFailure(IOException(), storedOnline = false).error)
    }

    @Test
    fun aKnownCauseStaysAsItIs() {
        for (storedOnline in listOf(true, false)) {
            assertEquals(VideoError.NO_SPACE, copyFailure(VideoFailure(VideoError.NO_SPACE), storedOnline).error)
        }
    }

    @Test
    fun onlyThePickersOnlineLibrariesCountAsStoredOnline() {
        val online = listOf("picker", "0", "com.google.android.apps.photos.cloudpicker", "media", "7")
        val onPhone = listOf("picker", "0", "com.android.providers.media.photopicker", "media", "7")
        assertTrue(isStoredOnline("media", online))
        assertFalse(isStoredOnline("media", onPhone))
        assertFalse(isStoredOnline("media", listOf("external", "video", "media", "7")))
        assertFalse(isStoredOnline("com.example.files", online))
    }
}
