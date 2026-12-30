package io.justus.app

import android.app.UiModeManager
import android.content.SharedPreferences
import android.content.res.Configuration
import androidx.appcompat.app.AppCompatDelegate
import java.io.File
import java.lang.reflect.Proxy
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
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

    /** The two interfaces of the phone's file, over a map. */
    private fun prefsInMemory(): SharedPreferences {
        val kept = mutableMapOf<Any?, Any?>()
        val editor = answering(SharedPreferences.Editor::class.java) { self, name, args ->
            if (name == "putString") kept[args[0]] = args[1]
            if (name == "apply") null else self
        }
        return answering(SharedPreferences::class.java) { _, name, args ->
            if (name == "edit") editor else kept.getOrDefault(args[0], args[1])
        }
    }

    private fun <T> answering(type: Class<T>, answer: (Any, String, Array<Any?>) -> Any?): T {
        val proxy = Proxy.newProxyInstance(type.classLoader, arrayOf(type)) { self, call, args ->
            answer(self, call.name, args ?: emptyArray())
        }
        return type.cast(proxy)!!
    }

    @Test fun theKeptChoiceIsUsedAtTheNextStart() {
        val prefs = prefsInMemory()
        startWithKeptTheme(prefs)
        assertEquals(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM, AppCompatDelegate.getDefaultNightMode())
        for (theme in listOf(AppTheme.DARK, AppTheme.LIGHT, AppTheme.AUTO)) {
            keepTheme(prefs, theme)
            startWithKeptTheme(prefs)
            assertEquals(theme.appMode, AppCompatDelegate.getDefaultNightMode())
        }
    }

    @Test fun onlyTheNightBitsMakeItDark() {
        val phone = Configuration()
        phone.uiMode = Configuration.UI_MODE_TYPE_NORMAL or Configuration.UI_MODE_NIGHT_YES
        assertTrue(phone.isDark())
        phone.uiMode = Configuration.UI_MODE_TYPE_CAR or Configuration.UI_MODE_NIGHT_NO
        assertFalse(phone.isDark())
    }

    /** A colour missing in one of them would be the same in light and dark. */
    @Test fun lightAndDarkNameTheSameColours() {
        fun names(folder: String) =
            Regex("<color name=\"([^\"]*)\"").findAll(File("src/main/res/$folder/colors.xml").readText())
                .map { it.groupValues[1] }.toSet()
        assertTrue("app_background" in names("values"))
        assertEquals(names("values"), names("values-night"))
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
