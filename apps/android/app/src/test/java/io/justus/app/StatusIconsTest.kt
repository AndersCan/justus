package io.justus.app

import org.junit.Assert.assertEquals
import org.junit.Test

class StatusIconsTest {
    private fun areDark(behind: BehindBar, phoneDark: Boolean, pageDark: Boolean) =
        statusIconsAreDark(behind, isPhoneDark = phoneDark, isPageDark = pageDark)

    @Test fun thePageDecidesWhateverThePhoneIsSetTo() {
        for (phoneDark in listOf(false, true)) {
            assertEquals(true, areDark(BehindBar.PAGE, phoneDark, pageDark = false))
            assertEquals(false, areDark(BehindBar.PAGE, phoneDark, pageDark = true))
        }
    }

    @Test fun lockScreenFollowsThePhoneWhateverThePageSaid() {
        for (pageDark in listOf(false, true)) {
            assertEquals(true, areDark(BehindBar.LOCK_SCREEN, phoneDark = false, pageDark))
            assertEquals(false, areDark(BehindBar.LOCK_SCREEN, phoneDark = true, pageDark))
        }
    }

    @Test fun fullscreenVideoIsAlwaysBlack() {
        for (phoneDark in listOf(false, true)) {
            for (pageDark in listOf(false, true)) {
                assertEquals(false, areDark(BehindBar.FULLSCREEN_VIDEO, phoneDark, pageDark))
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
