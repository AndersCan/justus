package io.justus.app

import org.junit.Assert.assertEquals
import org.junit.Test

class StatusIconsTest {
    private fun areDark(behind: BehindBar, appDark: Boolean, pageDark: Boolean) =
        statusIconsAreDark(behind, isAppDark = appDark, isPageDark = pageDark)

    @Test fun thePageDecidesWhateverTheAppIsSetTo() {
        for (appDark in listOf(false, true)) {
            assertEquals(true, areDark(BehindBar.PAGE, appDark, pageDark = false))
            assertEquals(false, areDark(BehindBar.PAGE, appDark, pageDark = true))
        }
    }

    @Test fun lockScreenFollowsTheAppWhateverThePageSaid() {
        for (pageDark in listOf(false, true)) {
            assertEquals(true, areDark(BehindBar.LOCK_SCREEN, appDark = false, pageDark))
            assertEquals(false, areDark(BehindBar.LOCK_SCREEN, appDark = true, pageDark))
        }
    }

    @Test fun fullscreenVideoIsAlwaysBlack() {
        for (appDark in listOf(false, true)) {
            for (pageDark in listOf(false, true)) {
                assertEquals(false, areDark(BehindBar.FULLSCREEN_VIDEO, appDark, pageDark))
            }
        }
    }

    @Test fun theBarIsDrawnOverTheLockScreenFirstThenTheVideoThenThePage() {
        assertEquals(BehindBar.LOCK_SCREEN, behindBarFor(isLocked = true, isCovered = false, isFullscreen = true))
        assertEquals(BehindBar.LOCK_SCREEN, behindBarFor(isLocked = false, isCovered = true, isFullscreen = false))
        assertEquals(BehindBar.FULLSCREEN_VIDEO, behindBarFor(isLocked = false, isCovered = false, isFullscreen = true))
        assertEquals(BehindBar.PAGE, behindBarFor(isLocked = false, isCovered = false, isFullscreen = false))
    }
}
