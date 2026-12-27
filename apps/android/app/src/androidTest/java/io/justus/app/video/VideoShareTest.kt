package io.justus.app.video

import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.provider.MediaStore
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageAndVideo
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.ImageOnly
import androidx.activity.result.contract.ActivityResultContracts.PickVisualMedia.VisualMediaType
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class VideoShareTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val pm = app.packageManager
    private val pkg = app.packageName

    private fun resolved(action: String, type: String): List<ResolveInfo> =
        pm.queryIntentActivities(Intent(action).setType(type), PackageManager.MATCH_DEFAULT_ONLY)

    @Test
    fun theShareMenuListsJustusOnceForPhotosVideosAndBoth() {
        for (action in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) {
            for (type in listOf("image/jpeg", "video/mp4", "*/*")) {
                val entries = resolved(action, type).count { it.activityInfo.packageName == pkg }
                assertEquals("$action $type", 1, entries)
            }
        }
    }

    @Test
    fun videoLibraryAddsNoPermission() {
        val asked = pm.getPackageInfo(pkg, PackageManager.GET_PERMISSIONS).requestedPermissions.orEmpty()
        assertFalse(asked.contains(android.Manifest.permission.WAKE_LOCK))
    }

    private fun picker(limit: Int, shown: VisualMediaType) = PickSeveral().createIntent(app, PickRequest(limit, shown))

    @Test
    fun pickerOffersNoMoreThanTheLimit() {
        fun most(limit: Int) = picker(limit, ImageAndVideo).getIntExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 1)
        assertEquals(1, most(1))
        assertEquals(5, most(5))
    }

    @Test
    fun aLimitAboveThePhonesOwnOpensThePickerWithThePhonesOwn() {
        val own = MediaStore.getPickImagesMaxLimit()
        assertEquals(own, picker(own + 1, ImageAndVideo).getIntExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, 1))
    }

    @Test
    fun pickerShowsPhotosAloneOnlyWhenAsked() {
        for (limit in listOf(1, 5)) {
            assertEquals("image/*", picker(limit, ImageOnly).type)
            assertNotEquals("image/*", picker(limit, ImageAndVideo).type)
        }
    }
}
