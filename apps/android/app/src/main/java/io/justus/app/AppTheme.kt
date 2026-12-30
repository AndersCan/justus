package io.justus.app

import android.app.UiModeManager
import android.content.Context
import android.content.SharedPreferences
import android.content.res.Configuration
import android.os.Build
import androidx.appcompat.app.AppCompatDelegate

private const val PREFS = "app-theme"
private const val KEY_CHOICE = "choice"

/** The choice in Settings, by the name the page has for it, with what stands for it on each Android. */
internal enum class AppTheme(val pageName: String, val phoneMode: Int, val appMode: Int) {
    AUTO("system", UiModeManager.MODE_NIGHT_AUTO, AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM),
    LIGHT("light", UiModeManager.MODE_NIGHT_NO, AppCompatDelegate.MODE_NIGHT_NO),
    DARK("dark", UiModeManager.MODE_NIGHT_YES, AppCompatDelegate.MODE_NIGHT_YES),
}

internal fun appThemeFor(pageName: String?): AppTheme =
    AppTheme.entries.find { it.pageName == pageName } ?: AppTheme.AUTO

/**
 * Makes the native screens light or dark as chosen, from now on. The phone keeps the choice from Android 12 on, so the
 * start screen has it too. On Android 10 and 11 the phone draws the start screen in its own light or dark.
 */
internal fun useTheme(context: Context, theme: AppTheme) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        context.getSystemService(UiModeManager::class.java).setApplicationNightMode(theme.phoneMode)
        return
    }
    keepTheme(themePrefs(context), theme)
    AppCompatDelegate.setDefaultNightMode(theme.appMode)
}

internal fun themePrefs(context: Context): SharedPreferences =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

internal fun keepTheme(prefs: SharedPreferences, theme: AppTheme) {
    prefs.edit().putString(KEY_CHOICE, theme.pageName).apply()
}

/** Android 10 and 11 forget the choice when the app ends. Before `super.attachBaseContext`, which picks the colours. */
internal fun startWithKeptTheme(prefs: SharedPreferences) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) return
    AppCompatDelegate.setDefaultNightMode(appThemeFor(prefs.getString(KEY_CHOICE, null)).appMode)
}

/** `Configuration.isNightModeActive`, which Android 10 does not have. */
internal fun Configuration.isDark(): Boolean =
    uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
