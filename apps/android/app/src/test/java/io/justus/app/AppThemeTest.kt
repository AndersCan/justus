package io.justus.app

import android.app.UiModeManager
import androidx.appcompat.app.AppCompatDelegate
import java.io.File
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AppThemeTest {
    @Test fun lightAndDarkWinOverThePhone() {
        val light = appThemeFor("light")
        val dark = appThemeFor("dark")
        assertEquals(UiModeManager.MODE_NIGHT_NO, light.phoneMode)
        assertEquals(AppCompatDelegate.MODE_NIGHT_NO, light.appMode)
        assertEquals(UiModeManager.MODE_NIGHT_YES, dark.phoneMode)
        assertEquals(AppCompatDelegate.MODE_NIGHT_YES, dark.appMode)
    }

    @Test fun autoAndAnythingUnknownFollowThePhone() {
        for (name in listOf("system", "", "sepia", null)) {
            assertEquals(UiModeManager.MODE_NIGHT_AUTO, appThemeFor(name).phoneMode)
            assertEquals(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM, appThemeFor(name).appMode)
        }
    }

    /** A new activity starts the backend again and drops an open sheet. */
    @Test fun turningDarkKeepsTheActivity() {
        val handled = Regex("configChanges=\"([^\"]*)\"").find(File("src/main/AndroidManifest.xml").readText())
        assertTrue("uiMode" in handled!!.groupValues[1].split("|"))
    }

    @Test fun everyThemeCanBeDark() {
        val themes = File("src/main/res").walk().filter { it.name == "themes.xml" }.toList()
        assertEquals(2, themes.size)
        for (theme in themes) assertTrue(theme.path, "parent=\"Theme.AppCompat.DayNight" in theme.readText())
    }
}
