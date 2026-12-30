package io.justus.app

import android.content.Context

private const val PREFS = "status-bar"
private const val KEY_PAGE_DARK = "page-dark"

internal enum class BehindBar { PAGE, LOCK_SCREEN, FULLSCREEN_VIDEO }

/** What the status bar is drawn over: the lock screen wins over a fullscreen video, which wins over the page. */
internal fun behindBarFor(isLocked: Boolean, isCovered: Boolean, isFullscreen: Boolean): BehindBar = when {
    isLocked || isCovered -> BehindBar.LOCK_SCREEN
    isFullscreen -> BehindBar.FULLSCREEN_VIDEO
    else -> BehindBar.PAGE
}

/**
 * Whether the clock and battery are dark. The lock screen is dark when the phone is in dark mode, a fullscreen video
 * is on black, and the page says itself whether it is dark ([isPageDark], with the photo viewer counted in).
 */
internal fun statusIconsAreDark(behind: BehindBar, isPhoneDark: Boolean, isPageDark: Boolean): Boolean =
    when (behind) {
        BehindBar.LOCK_SCREEN -> !isPhoneDark
        BehindBar.FULLSCREEN_VIDEO -> false
        BehindBar.PAGE -> !isPageDark
    }

/** The page's own look, without the photo viewer: the app starts on the page. Light until the page has said otherwise. */
internal fun readPageIsDark(context: Context): Boolean =
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean(KEY_PAGE_DARK, false)

internal fun writePageIsDark(context: Context, isDark: Boolean) {
    context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean(KEY_PAGE_DARK, isDark).apply()
}
