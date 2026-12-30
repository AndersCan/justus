package io.justus.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class StatusIconsTest {
    @Test fun darkOnThePageWhateverThePhoneIsSetTo() {
        assertTrue(statusIconsAreDark(lockShown = false, phoneIsDark = false))
        assertTrue(statusIconsAreDark(lockShown = false, phoneIsDark = true))
    }

    @Test fun lockScreenFollowsThePhone() {
        assertTrue(statusIconsAreDark(lockShown = true, phoneIsDark = false))
        assertFalse(statusIconsAreDark(lockShown = true, phoneIsDark = true))
    }
}
