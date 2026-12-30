package io.justus.app

internal enum class BehindBar { PAGE, LOCK_SCREEN, FULLSCREEN_VIDEO }

/** What the status bar is drawn over: the lock screen wins over a fullscreen video, which wins over the page. */
internal fun behindBarFor(isLocked: Boolean, isCovered: Boolean, isFullscreen: Boolean): BehindBar = when {
    isLocked || isCovered -> BehindBar.LOCK_SCREEN
    isFullscreen -> BehindBar.FULLSCREEN_VIDEO
    else -> BehindBar.PAGE
}

/**
 * Whether the clock and battery are dark. The lock screen is light or dark as the app is ([isAppDark]), a fullscreen
 * video is on black, and the page says itself whether it is dark ([isPageDark], with the photo viewer counted in).
 */
internal fun statusIconsAreDark(behind: BehindBar, isAppDark: Boolean, isPageDark: Boolean): Boolean =
    when (behind) {
        BehindBar.LOCK_SCREEN -> !isAppDark
        BehindBar.FULLSCREEN_VIDEO -> false
        BehindBar.PAGE -> !isPageDark
    }
