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

    private fun facts(
        notMetered: Boolean = false,
        temporarilyNotMetered: Boolean = false,
        isVpn: Boolean = false,
        overWifi: Boolean = false,
        overCellular: Boolean = false,
    ) = DefaultNetworkFacts(notMetered, temporarilyNotMetered, isVpn, overWifi, overCellular)

    @Test fun aNotMeteredDefaultNetworkIsNotMobileData() {
        assertFalse(mobileDataFrom(facts(notMetered = true, isVpn = true, overCellular = true), listOf(true)))
        assertFalse(mobileDataFrom(facts(temporarilyNotMetered = true, overCellular = true), emptyList()))
    }

    @Test fun aMeteredNetworkThatIsNotAVpnIsMobileData() {
        assertTrue(mobileDataFrom(facts(overWifi = true), listOf(false)))
        assertTrue(mobileDataFrom(facts(overCellular = true), emptyList()))
    }

    @Test fun aMeteredVpnOverWifiWithOnlyNotMeteredWifiIsNotMobileData() {
        assertFalse(mobileDataFrom(facts(isVpn = true, overWifi = true), listOf(false)))
        assertFalse(mobileDataFrom(facts(isVpn = true, overWifi = true), listOf(false, false)))
    }

    @Test fun aMeteredVpnOverAnyMeteredWifiIsMobileData() {
        assertTrue(mobileDataFrom(facts(isVpn = true, overWifi = true), listOf(false, true)))
        assertTrue(mobileDataFrom(facts(isVpn = true, overWifi = true), listOf(true)))
    }

    @Test fun aMeteredVpnOverCellularIsMobileDataWithOrWithoutWifi() {
        assertTrue(mobileDataFrom(facts(isVpn = true, overCellular = true), listOf(false)))
        assertTrue(mobileDataFrom(facts(isVpn = true, overWifi = true, overCellular = true), listOf(false)))
    }

    @Test fun aMeteredVpnWithNoWifiOrEthernetUnderItIsMobileData() {
        assertTrue(mobileDataFrom(facts(isVpn = true), listOf(false)))
    }

    @Test fun aMeteredVpnOverWifiWithNoOwnNetworkKnownYetIsMobileData() {
        assertTrue(mobileDataFrom(facts(isVpn = true, overWifi = true), emptyList()))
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
