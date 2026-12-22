package io.justus.app

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class MailRuleTest {
    @Test fun tappedMailtoInMainFrameOpensMailApp() = assertTrue(opensMailApp("mailto", true, true))

    @Test fun schemeIsCaseInsensitive() = assertTrue(opensMailApp("MAILTO", true, true))

    @Test fun withoutGestureStaysInWebView() = assertFalse(opensMailApp("mailto", true, false))

    @Test fun subFrameStaysInWebView() = assertFalse(opensMailApp("mailto", false, true))

    @Test fun otherSchemesStayInWebView() {
        assertFalse(opensMailApp("https", true, true))
        assertFalse(opensMailApp("tel", true, true))
        assertFalse(opensMailApp(null, true, true))
    }
}
