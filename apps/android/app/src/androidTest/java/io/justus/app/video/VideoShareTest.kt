package io.justus.app.video

import android.content.ComponentName
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class VideoShareTest {
    private val app = InstrumentationRegistry.getInstrumentation().targetContext
    private val pm = app.packageManager
    private val pkg = app.packageName
    private val alias = ComponentName(pkg, "io.justus.app.ShareVideo")

    private fun resolved(action: String, type: String): List<ResolveInfo> =
        pm.queryIntentActivities(Intent(action).setType(type), PackageManager.MATCH_DEFAULT_ONLY)

    private fun packageListed(action: String, type: String): Boolean =
        resolved(action, type).any { it.activityInfo.packageName == pkg }

    private fun aliasListed(action: String, type: String): Boolean =
        resolved(action, type).any { it.activityInfo.name == alias.className }

    @Test
    fun videoSharesNotListedWhileAliasDisabledButImageShareIs() {
        assertFalse(packageListed(Intent.ACTION_SEND, "video/mp4"))
        assertFalse(packageListed(Intent.ACTION_SEND_MULTIPLE, "video/mp4"))
        assertTrue(packageListed(Intent.ACTION_SEND, "image/jpeg"))
    }

    @Test
    fun enablingShareVideoListsItForVideo() {
        try {
            pm.setComponentEnabledSetting(alias, PackageManager.COMPONENT_ENABLED_STATE_ENABLED, PackageManager.DONT_KILL_APP)
            assertTrue("SEND video/mp4 not listed", aliasListed(Intent.ACTION_SEND, "video/mp4"))
            assertTrue("SEND_MULTIPLE video/mp4 not listed", aliasListed(Intent.ACTION_SEND_MULTIPLE, "video/mp4"))
        } finally {
            pm.setComponentEnabledSetting(alias, PackageManager.COMPONENT_ENABLED_STATE_DEFAULT, PackageManager.DONT_KILL_APP)
        }
    }
}
