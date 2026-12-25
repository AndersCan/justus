package io.justus.app.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class NetworkRuleTest {
    @Test fun aNetworkNotMarkedNotMeteredIsMetered() = assertTrue(meteredFrom(notMetered = false, temporarilyNotMetered = false))

    @Test fun notMeteredOrTemporarilyNotMeteredIsNotMetered() {
        assertFalse(meteredFrom(notMetered = true, temporarilyNotMetered = false))
        assertFalse(meteredFrom(notMetered = false, temporarilyNotMetered = true))
    }

    @Test fun theFirstValueIsTold() = assertTrue(TellRule().changed(true))

    @Test fun anUnchangedValueIsNotToldAgain() {
        val rule = TellRule()
        assertTrue(rule.changed(true))
        assertFalse(rule.changed(true))
        assertTrue(rule.changed(false))
    }

    @Test fun aReadAnswerCountsAsTold() {
        val rule = TellRule()
        rule.answered(true)
        assertFalse(rule.changed(true))
        assertTrue(rule.changed(false))
    }

    @Test fun aSequenceTellsOnlyChanges() {
        val rule = TellRule()
        assertEquals(listOf(true, false, true, false, true), listOf(true, true, false, false, true).map(rule::changed))
    }
}
